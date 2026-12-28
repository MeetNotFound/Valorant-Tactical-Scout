import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  createScene,
  createCamera,
  createRenderer,
  createLights,
  createGridHelper,
} from "@/lib/three-setup";
import {
  fitLevel,
  gridToWorld,
  GridEnvelope,
  MapFit,
} from "@/lib/sceneFit";
import {
  getMaps,
  RoundTimeline,
  TimelineEvent,
} from "@/lib/api";
import { agentIdlePath, agentWalkPath } from "@/lib/models";
import {
  hasCalloutsMap,
  loadCalloutsMap,
  CalloutsMapHandle,
  CalloutsMeta,
  radarToModel,
} from "@/lib/callouts/load";

interface Map3DProps {
  mapId: string;
  agents: any[]; // { agentId, position, animation, aimVector }
  heatmapPoints: any[];
  selectedAgentId?: string;
  /** per-round replay (positions + actions) from GET /api/v1/timeline */
  timeline?: RoundTimeline | null;
  /** round the dashboard is on; the timeline only applies when it matches */
  roundNumber?: number;
  playing?: boolean;
  /** fired once when the current round's playback reaches its end */
  onRoundEnd?: () => void;
  /** 0..1 through the current round, throttled to ~4 Hz */
  onProgress?: (frac: number) => void;
  /** scrub request from the round's time slider; `seq` makes each one unique */
  seek?: { t: number; seq: number } | null;
  /** playback rate multiplier over PLAYBACK_SPEED (0.5 = slow-mo … 4 = fast) */
  speed?: number;
}

/** Target height of an agent model, in fitted world units. */
const AGENT_HEIGHT = 70;
/** Round playback speed: a ~100s round plays out in ~33s. */
const PLAYBACK_SPEED = 3;
/** Real milliseconds an event marker stays on screen. */
const MARKER_LIFE_MS = 2800;
/** An event further behind the playhead than this is skipped (scrubbing). */
const MARKER_LAG_S = 6;
/** GRID units/s above which a player counts as running (walk anim). */
const WALK_SPEED = 100;

interface PlayerInst {
  playerId: string;
  agentId: string;
  root: THREE.Group;
  footOffset: number;
  mixer: THREE.AnimationMixer | null;
  idle: THREE.AnimationAction | null;
  walk: THREE.AnimationAction | null;
  moving: boolean;
  yaw: number;
  lastWorld: THREE.Vector3 | null;
  alive: boolean;
  label: HTMLElement;
  labelWorld: THREE.Vector3;
}

interface Marker {
  el: HTMLElement;
  ring: THREE.Mesh;
  born: number;
  expireT: number;
  world: THREE.Vector3;
}

interface AgentTemplate {
  root: THREE.Group;
  footOffset: number;
  idle?: THREE.AnimationClip;
  /**
   * Walk clip, fetched in the background: idle GLBs are 10-16 MB each, so
   * waiting for the walk file too would keep agents invisible for twice as
   * long. Instances attach the clip whenever it lands.
   */
  walkP?: Promise<THREE.AnimationClip | undefined>;
  fallback: boolean;
}

/** local shape of a timeline player (name lookups for kill markers) */
interface TimelinePlayerLite {
  player_id: string;
  name?: string;
}

const TEAM_COLORS: Record<string, string> = {
  attacker: "#FB7185",
  defender: "#38BDF8",
};

const CATEGORY_COLORS: Record<string, string> = {
  stall: "#ffb020",
  smoke: "#a78bfa",
  recon: "#34d399",
  flash: "#f472b6",
  wall: "#60a5fa",
  ability: "#94a3b8",
};

const TYPE_COLORS: Record<string, string> = {
  kill: "#ef4444",
  plant: "#f97316",
  defuse: "#22d3ee",
  round_end: "#e2e8f0",
};

/** Free a loaded model tree (each GLTFLoader load is unshared, so this is safe). */
function disposeTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      for (const v of Object.values(mat)) {
        const tex = v as THREE.Texture | undefined;
        if (tex && tex.isTexture) tex.dispose();
      }
      mat.dispose();
    }
  });
}

/** Soft radial dot for the heatmap points (shared, created once). */
let dotTexture: THREE.Texture | null = null;
function getDotTexture(): THREE.Texture {
  if (dotTexture) return dotTexture;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.4, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  dotTexture = new THREE.CanvasTexture(c);
  return dotTexture;
}

function lerpHex(
  a: [number, number, number],
  b: [number, number, number],
  k: number
): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

/** Cool -> warm heatmap ramp: blue -> cyan -> green -> yellow -> red.
 * A two-stop blue->yellow lerp passes through desaturated grey, which
 * washes the cold cells (the median cell holds 2 rounds) into the map. */
function heatColor(intensity: number): [number, number, number] {
  const i = Math.min(1, Math.max(0, intensity));
  if (i < 0.35) return lerpHex([0.15, 0.4, 1.0], [0.1, 0.9, 0.95], i / 0.35);
  if (i < 0.65)
    return lerpHex([0.1, 0.9, 0.95], [0.3, 0.95, 0.25], (i - 0.35) / 0.3);
  if (i < 0.85)
    return lerpHex([0.3, 0.95, 0.25], [1.0, 0.85, 0.15], (i - 0.65) / 0.2);
  return lerpHex([1.0, 0.85, 0.15], [1.0, 0.2, 0.1], (i - 0.85) / 0.15);
}

const Map3D: React.FC<Map3DProps> = ({
  mapId,
  agents,
  heatmapPoints,
  selectedAgentId,
  timeline,
  roundNumber,
  playing,
  onRoundEnd,
  onProgress,
  seek,
  speed = 1,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<THREE.Scene | null>(null);
  const [fit, setFit] = useState<MapFit | null>(null);
  const [envelope, setEnvelope] = useState<GridEnvelope | null>(null);
  /** true while a callouts-format map is on screen (cut-away only applies) */
  const [hasCut, setHasCut] = useState(false);
  const [cutAbove, setCutAbove] = useState(false);
  /** hand tool: left-drag pans instead of orbiting */
  const [panMode, setPanMode] = useState(false);
  /** map load lifecycle: "loading" until the geometry is fitted (or the load
     definitively fails), so the overlay can hold the scene back */
  const [mapState, setMapState] = useState<"loading" | "ready" | "failed">(
    "loading"
  );
  /** flips true one painted frame after mapState settles - the reveal */
  const [revealed, setRevealed] = useState(false);
  /** map location names only - player names are never affected */
  const [showCalloutNames, setShowCalloutNames] = useState(true);
  /** pre-aim rays: draw each player's last known aim direction on the map */
  const [showAimRays, setShowAimRays] = useState(false);
  /** ability-cast heat overlay (the point cloud) - toggleable from the toolbar */
  const [showHeat, setShowHeat] = useState(true);
  // Store animation mixers per agent for updates
  const mixerRef = useRef<Map<string, THREE.AnimationMixer>>(new Map());
  const agentModelRef = useRef<Map<string, THREE.Group>>(new Map());
  const mapRootRef = useRef<THREE.Group | null>(null);
  const calloutsRef = useRef<CalloutsMapHandle | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const gridRef = useRef<THREE.Object3D | null>(null);
  /** meta of the loaded callouts map; drives the callout-name overlay */
  const [calloutsMeta, setCalloutsMeta] = useState<CalloutsMeta | null>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  /** player names + event markers, projected every frame */
  const hudRef = useRef<HTMLDivElement>(null);
  /** one placed callout name per map.json label, pinned to a world spot */
  const labelItemsRef = useRef<
    Array<{ el: HTMLElement; world: THREE.Vector3; w: number; h: number }>
  >([]);
  /** CSS size of the canvas, kept by onResize - reading it per frame would thrash layout */
  const viewSizeRef = useRef({ w: 1, h: 1 });

  // --- replay playback state (read by the animation loop) -----------------
  /** true when this map ships replay data at all - even mid-fetch for the
   * round we are switching to. Used to keep the snapshot (heatmap) agents
   * from being reloaded during the brief gap between two rounds' timelines. */
  const replayAvailable =
    !!timeline && timeline.map_id.toLowerCase() === mapId.toLowerCase();
  /** the timeline only applies while it matches the dashboard's round/map */
  const activeTl =
    timeline &&
    roundNumber != null &&
    timeline.round_number === roundNumber &&
    timeline.map_id.toLowerCase() === mapId.toLowerCase()
      ? timeline
      : null;
  const activeTlRef = useRef<RoundTimeline | null>(null);
  const playingRef = useRef(false);
  /** playback rate multiplier, read by the animation loop's closure */
  const speedRef = useRef(1);
  const onRoundEndRef = useRef<(() => void) | undefined>(undefined);
  const onProgressRef = useRef<((f: number) => void) | undefined>(undefined);
  const playheadRef = useRef(0);
  const endedRef = useRef(false);
  const fitRef = useRef<MapFit | null>(null);
  const envelopeRef = useRef<GridEnvelope | null>(null);
  /** scene-side playback control, installed by the main effect */
  const playbackRef = useRef<{
    reset: (tl: RoundTimeline | null) => void;
    restart: () => void;
    seek: (t: number) => void;
    clearPlayers: () => void;
  } | null>(null);
  /** map-location names can be toggled without touching player names */
  const showCalloutNamesRef = useRef(true);
  /** read by the animation loop (runs on a closure created once) */
  const showAimRaysRef = useRef(false);

  activeTlRef.current = activeTl;
  playingRef.current = !!playing;
  speedRef.current = speed;
  showCalloutNamesRef.current = showCalloutNames;
  showAimRaysRef.current = showAimRays;
  onRoundEndRef.current = onRoundEnd;
  onProgressRef.current = onProgress;
  fitRef.current = fit;
  envelopeRef.current = envelope;

  // --- scene / renderer / animation loop (created once) -------------------
  useEffect(() => {
    if (!containerRef.current) return;

    const scene = createScene();
    const camera = createCamera();
    const renderer = createRenderer(containerRef.current);
    const { ambient, dirLight } = createLights();

    scene.add(ambient, dirLight);
    const gridHelper = createGridHelper();
    scene.add(gridHelper);
    gridRef.current = gridHelper;

    // callouts.io-style navigation: drag = orbit, right-drag = pan,
    // wheel = zoom towards the cursor.
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.zoomToCursor = true;
    // press-and-hold the middle button to pan; without this the browser's
    // autoscroll takes the gesture (the hand tool keeps the left button)
    controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
    controls.maxPolarAngle = Math.PI * 0.49; // never dive under the floor
    controls.minDistance = 80;
    controls.maxDistance = 16000;
    controls.target.set(0, 0, 0);
    controls.update();
    controlsRef.current = controls;

    // grab / grabbing cursor for every drag on the canvas (design.css), and
    // swallow the middle click so Chromium never starts its autoscroll pan
    const canvas = renderer.domElement;
    canvas.classList.add("map3d-canvas");
    const startGrab = () => {
      // hand keyboard focus back to the page so spacebar drives the replay
      // instead of re-activating whichever toolbar button was hit last
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body) active.blur();
      canvas.classList.add("is-grabbing");
    };
    const endGrab = () => canvas.classList.remove("is-grabbing");
    const blockMiddle = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };
    canvas.addEventListener("pointerdown", startGrab);
    canvas.addEventListener("mousedown", blockMiddle);
    canvas.addEventListener("pointercancel", endGrab);
    canvas.addEventListener("pointerleave", endGrab);
    window.addEventListener("pointerup", endGrab);

    // Debug hook for headless verification (screenshots, draw-call stats).
    (window as unknown as Record<string, unknown>).__map3d = {
      scene,
      camera,
      renderer,
      controls,
      // live React state for alignment audits (fit changes per map)
      get fit() {
        return fitRef.current;
      },
      get envelope() {
        return envelopeRef.current;
      },
      // playback internals for headless verification (frame liveness, playhead)
      get playback() {
        return {
          frame: frameCount,
          playing: playingRef.current,
          playhead: playheadRef.current,
          ended: endedRef.current,
          hasTl: !!activeTlRef.current,
          speed: speedRef.current,
        };
      },
    };

    setScene(scene);

    let frameId = 0;
    const clock = new THREE.Clock();
    const _lv = new THREE.Vector3();

    // ---- replay: agent instances ---------------------------------------
    const playerInsts = new Map<string, PlayerInst>();
    const templates = new Map<string, Promise<AgentTemplate>>();
    const markers: Marker[] = [];
    const deathTimes = new Map<string, number>();
    let timelinePlayers: TimelinePlayerLite[] = [];
    let frameCursor = 0;
    let viewCursor = 0;
    let markerCursor = 0;
    let instanceToken = 0;
    let progressAcc = 0;
    /** animate-loop heartbeat, read through __map3d.playback */
    let frameCount = 0;
    const ringGeo = new THREE.RingGeometry(15, 22, 28);
    ringGeo.rotateX(-Math.PI / 2);

    // ---- pre-aim rays -----------------------------------------------------
    // One segment per player, rebuilt every frame from the timeline's `v`
    // data (aim vectors sampled from ability supplements - the raw feed has
    // no per-frame view). Geometry is grown on demand as rosters change.
    const aimRayMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });
    const aimRays = new THREE.LineSegments(new THREE.BufferGeometry(), aimRayMat);
    aimRays.name = "aim_rays";
    aimRays.frustumCulled = false;
    aimRays.visible = false;
    scene.add(aimRays);
    const RAY_LEN = 150; // world units - about two agent-heights of sightline

    /** Make sure the segment buffer holds `n` line segments (2 verts each). */
    const ensureRayCapacity = (n: number) => {
      const needed = n * 2;
      const pos = aimRays.geometry.getAttribute("position");
      if (pos && pos.count === needed) return pos as THREE.BufferAttribute;
      const arr = new Float32Array(needed * 3);
      aimRays.geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(arr, 3)
      );
      return aimRays.geometry.getAttribute("position") as THREE.BufferAttribute;
    };

    const fallbackTemplate = (): AgentTemplate => {
      const root = new THREE.Group();
      const mesh = new THREE.Mesh(
        new THREE.CapsuleGeometry(14, 42, 4, 10),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 })
      );
      mesh.position.y = 35; // feet on the ground plane
      root.add(mesh);
      return { root, footOffset: 0, fallback: true };
    };

    const buildTemplate = async (agentId?: string): Promise<AgentTemplate> => {
      const idlePath = agentId ? agentIdlePath(agentId) : "";
      if (!idlePath) return fallbackTemplate();
      const loader = new GLTFLoader();
      try {
        const gltf = await loader.loadAsync(idlePath);
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const h = box.max.y - box.min.y;
        if (h > 0.0001) root.scale.setScalar(AGENT_HEIGHT / h);
        const scaled = new THREE.Box3().setFromObject(root);
        const walkPath = agentWalkPath(agentId);
        const walkP = walkPath
          ? loader
              .loadAsync(walkPath)
              .then((g) => g.animations[0])
              .catch(() => undefined)
          : Promise.resolve(undefined);
        return {
          root,
          footOffset: scaled.min.y,
          idle: gltf.animations[0],
          walkP,
          fallback: false,
        };
      } catch (err) {
        console.warn(`Agent model unavailable: ${agentId}`, err);
        return fallbackTemplate();
      }
    };

    const getTemplate = (agentId?: string): Promise<AgentTemplate> => {
      const key = (agentId || "").toLowerCase();
      if (!key) return Promise.resolve(fallbackTemplate());
      let p = templates.get(key);
      if (!p) {
        p = buildTemplate(agentId);
        templates.set(key, p);
      }
      return p;
    };

    const removePlayer = (playerId: string) => {
      const inst = playerInsts.get(playerId);
      if (!inst) return;
      scene.remove(inst.root);
      inst.mixer?.stopAllAction();
      inst.label.remove();
      playerInsts.delete(playerId);
    };

    const clearPlayers = () => {
      for (const id of Array.from(playerInsts.keys())) removePlayer(id);
    };

    const clearMarkers = () => {
      for (const m of markers) {
        m.el.remove();
        scene.remove(m.ring);
        (m.ring.material as THREE.Material).dispose();
      }
      markers.length = 0;
    };

    const playerName = (id?: string) =>
      id ? timelinePlayers.find((p) => p.player_id === id)?.name || id : "";

    const ensurePlayers = async (tl: RoundTimeline) => {
      const token = ++instanceToken;
      const wanted = new Set(tl.players.map((p) => p.player_id));
      for (const id of Array.from(playerInsts.keys())) {
        if (!wanted.has(id)) removePlayer(id);
      }
      for (const p of tl.players) {
        if (playerInsts.has(p.player_id)) continue;
        const tpl = await getTemplate(p.agent_id);
        if (token !== instanceToken) return; // superseded by a newer round
        if (playerInsts.has(p.player_id)) continue;

        const model = cloneSkinned(tpl.root) as THREE.Group;
        if (tpl.fallback) {
          // per-player team colour (the shared fallback material can't be tinted)
          model.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (mesh.isMesh) {
              const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
              mat.color.set(TEAM_COLORS[p.side || ""] || "#cbd5e1");
              mesh.material = mat;
            }
          });
        }
        const root = new THREE.Group();
        root.add(model);

        const mixer = new THREE.AnimationMixer(model);
        let idle: THREE.AnimationAction | null = null;
        if (tpl.idle) {
          idle = mixer.clipAction(tpl.idle);
          idle.play();
        }

        const color = TEAM_COLORS[p.side || ""] || "#cbd5e1";
        const label = document.createElement("div");
        label.textContent = p.name || p.player_id;
        label.style.position = "absolute";
        label.style.left = "0";
        label.style.top = "0";
        label.style.padding = "1px 6px";
        label.style.borderRadius = "999px";
        label.style.background = "rgba(6, 8, 12, 0.78)";
        label.style.border = `1px solid ${color}99`;
        label.style.color = color;
        label.style.font = "600 10px/1.5 ui-sans-serif, system-ui, sans-serif";
        label.style.letterSpacing = "0.05em";
        label.style.whiteSpace = "nowrap";
        label.style.pointerEvents = "none";
        label.style.willChange = "transform";
        label.style.textShadow = "0 1px 2px rgba(0,0,0,0.9)";
        hudRef.current?.appendChild(label);

        // small team ring at the feet, so sides read from the top-down view
        const disc = new THREE.Mesh(
          new THREE.RingGeometry(17, 23, 24).rotateX(-Math.PI / 2),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(color),
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
            side: THREE.DoubleSide,
          })
        );
        disc.position.y = tpl.footOffset + 1.5;
        root.add(disc);

        const inst: PlayerInst = {
          playerId: p.player_id,
          agentId: (p.agent_id || "").toLowerCase(),
          root,
          footOffset: tpl.footOffset,
          mixer,
          idle,
          walk: null,
          moving: false,
          yaw: 0,
          lastWorld: null,
          alive: true,
          label,
          labelWorld: new THREE.Vector3(),
        };
        if (tpl.walkP) {
          tpl.walkP.then((clip) => {
            if (!clip || playerInsts.get(p.player_id) !== inst) return;
            inst.walk = inst.mixer!.clipAction(clip);
            if (inst.moving) {
              inst.walk.play();
              inst.idle?.crossFadeTo(inst.walk, 0.25, false);
            }
          });
        }
        playerInsts.set(p.player_id, inst);
        scene.add(root);
      }
    };

    const setMoving = (inst: PlayerInst, moving: boolean) => {
      if (inst.moving === moving) return;
      inst.moving = moving;
      if (!inst.walk || !inst.idle) return;
      const to = moving ? inst.walk : inst.idle;
      const from = moving ? inst.idle : inst.walk;
      to.enabled = true;
      to.reset().play();
      from?.crossFadeTo(to, 0.25, false);
    };

    /** Linear interpolation between the two frames around `t`. */
    const samplePositions = (tl: RoundTimeline, t: number): (number | null)[] => {
      const frames = tl.frames;
      if (!frames.length) return [];
      let k = frameCursor;
      if (k >= frames.length) k = frames.length - 1;
      while (k + 1 < frames.length && frames[k + 1].t <= t) k++;
      while (k > 0 && frames[k].t > t) k--;
      frameCursor = k;
      const f0 = frames[k];
      if (t <= f0.t || k + 1 >= frames.length) return f0.p;
      const f1 = frames[k + 1];
      const a = (t - f0.t) / Math.max(1e-6, f1.t - f0.t);
      const out: (number | null)[] = new Array(f0.p.length);
      for (let i = 0; i < f0.p.length; i++) {
        const v0 = f0.p[i];
        const v1 = f1.p[i];
        out[i] = v0 == null ? v1 : v1 == null ? v0 : v0 + (v1 - v0) * a;
      }
      return out;
    };

    /** Same interpolation for the aim vectors (`v`); null when the round
     * carries no aim data (no ability casts, or a pre-aim-less payload). */
    const sampleViews = (
      tl: RoundTimeline,
      t: number
    ): (number | null)[] | null => {
      const frames = tl.frames;
      if (!frames.length) return null;
      let k = viewCursor;
      if (k >= frames.length) k = frames.length - 1;
      while (k + 1 < frames.length && frames[k + 1].t <= t) k++;
      while (k > 0 && frames[k].t > t) k--;
      viewCursor = k;
      const f0 = frames[k];
      if (!f0.v) return null;
      if (t <= f0.t || k + 1 >= frames.length) return f0.v;
      const f1 = frames[k + 1];
      if (!f1.v || f1.v.length !== f0.v.length) return f0.v;
      const a = (t - f0.t) / Math.max(1e-6, f1.t - f0.t);
      const out: (number | null)[] = new Array(f0.v.length);
      for (let i = 0; i < f0.v.length; i++) {
        const v0 = f0.v[i];
        const v1 = f1.v[i];
        out[i] = v0 == null ? v1 : v1 == null ? v0 : v0 + (v1 - v0) * a;
      }
      return out;
    };

    const markerStyle = (ev: TimelineEvent) => {
      if (ev.type === "ability") {
        return {
          color: CATEGORY_COLORS[ev.category || ""] || CATEGORY_COLORS.ability,
          text: (ev.ability || "ability").replace(/[-_]/g, " "),
        };
      }
      const victim = playerName(ev.target_id);
      const killer = playerName(ev.player_id);
      switch (ev.type) {
        case "kill":
          return {
            color: TYPE_COLORS.kill,
            text: killer && victim ? `${killer} ✕ ${victim}` : `✕ ${victim || ""}`,
          };
        case "plant":
          return { color: TYPE_COLORS.plant, text: "SPIKE PLANTED" };
        case "defuse":
          return { color: TYPE_COLORS.defuse, text: "DEFUSING" };
        default:
          return { color: TYPE_COLORS.round_end, text: ev.type };
      }
    };

    const spawnMarker = (ev: TimelineEvent, t: number) => {
      const layer = hudRef.current;
      if (!layer) return;
      let world: THREE.Vector3 | null = null;
      const fitNow = fitRef.current;
      if (ev.x != null && ev.y != null && fitNow) {
        const w = gridToWorld(ev.x, ev.y, envelopeRef.current, fitNow);
        world = new THREE.Vector3(w.x, w.y, w.z);
      } else if (ev.player_id && playerInsts.has(ev.player_id)) {
        world = playerInsts.get(ev.player_id)!.root.position.clone();
      } else if (ev.target_id && playerInsts.has(ev.target_id)) {
        world = playerInsts.get(ev.target_id)!.root.position.clone();
      }
      if (!world) return;

      const { color, text } = markerStyle(ev);
      const el = document.createElement("div");
      el.textContent = ev.type === "ability" ? text.toUpperCase() : text;
      el.style.position = "absolute";
      el.style.left = "0";
      el.style.top = "0";
      el.style.padding = "2px 7px";
      el.style.borderRadius = "6px";
      el.style.background = "rgba(6, 8, 12, 0.82)";
      el.style.border = `1px solid ${color}`;
      el.style.color = color;
      el.style.font = "700 10px/1.4 ui-sans-serif, system-ui, sans-serif";
      el.style.letterSpacing = "0.07em";
      el.style.whiteSpace = "nowrap";
      el.style.pointerEvents = "none";
      el.style.willChange = "transform, opacity";
      el.style.textShadow = "0 1px 2px rgba(0,0,0,0.9)";
      layer.appendChild(el);

      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(color),
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      ring.position.set(world.x, world.y + 3, world.z);
      scene.add(ring);

      markers.push({
        el,
        ring,
        born: performance.now(),
        expireT: t + MARKER_LAG_S + MARKER_LIFE_MS / 1000,
        world,
      });
    };

    const updateMarkers = (t: number) => {
      const now = performance.now();
      for (let i = markers.length - 1; i >= 0; i--) {
        const m = markers[i];
        const age = (now - m.born) / MARKER_LIFE_MS;
        if (age >= 1 || t > m.expireT) {
          m.el.style.opacity = "0";
          m.el.remove();
          scene.remove(m.ring);
          (m.ring.material as THREE.Material).dispose();
          markers.splice(i, 1);
        } else {
          m.el.style.opacity = String(1 - Math.max(0, (age - 0.6) / 0.4));
          const mat = m.ring.material as THREE.MeshBasicMaterial;
          mat.opacity = 0.9 * (1 - age * age);
        }
      }
    };

    const applyDeaths = (tl: RoundTimeline | null) => {
      deathTimes.clear();
      if (!tl) return;
      for (const ev of tl.events) {
        if (ev.type === "kill" && ev.target_id) {
          const prev = deathTimes.get(ev.target_id);
          if (prev === undefined || ev.t < prev) deathTimes.set(ev.target_id, ev.t);
        }
      }
    };

    const showAllPlayers = () => {
      playerInsts.forEach((inst) => {
        inst.alive = true;
        inst.lastWorld = null;
        inst.root.visible = true;
        inst.label.style.display = "block";
      });
    };

    const resetPlayback = (tl: RoundTimeline | null) => {
      playheadRef.current = 0;
      endedRef.current = false;
      frameCursor = 0;
      viewCursor = 0;
      markerCursor = 0;
      progressAcc = 0;
      clearMarkers();
      timelinePlayers = tl ? tl.players : [];
      applyDeaths(tl);
      if (tl) ensurePlayers(tl);
      showAllPlayers();
      onProgressRef.current?.(0);
    };

    const restartPlayback = () => {
      playheadRef.current = 0;
      endedRef.current = false;
      frameCursor = 0;
      viewCursor = 0;
      markerCursor = 0;
      progressAcc = 0;
      clearMarkers();
      showAllPlayers();
      onProgressRef.current?.(0);
    };

    /** Jump the round to `t` (time slider): agents, deaths and any event
     * markers from the last few seconds all re-derive from the new playhead. */
    const seekPlayback = (t: number) => {
      const dur = activeTlRef.current?.duration_s ?? 0;
      playheadRef.current = Math.max(0, Math.min(t, dur));
      endedRef.current = dur > 0 && playheadRef.current >= dur;
      frameCursor = 0;
      viewCursor = 0;
      markerCursor = 0;
      progressAcc = 0;
      clearMarkers();
      // updateRound() runs every frame and re-spawns markers within
      // MARKER_LAG_S of the new playhead, so scrubbing feels continuous.
      onProgressRef.current?.(dur > 0 ? playheadRef.current / dur : 0);
    };

    playbackRef.current = {
      reset: resetPlayback,
      restart: restartPlayback,
      seek: seekPlayback,
      clearPlayers,
    };

    /** Move every agent to its interpolated spot for playhead `t`. */
    const updateRound = (tl: RoundTimeline, t: number, playbackDt: number) => {
      const fitNow = fitRef.current;
      if (!fitNow) return;
      const pos = samplePositions(tl, t);
      const players = tl.players;
      for (let i = 0; i < players.length; i++) {
        const inst = playerInsts.get(players[i].player_id);
        if (!inst) continue;
        const gx = pos[i * 2];
        const gy = pos[i * 2 + 1];
        if (gx != null && gy != null) {
          const w = gridToWorld(gx, gy, envelopeRef.current, fitNow);
          const prev = inst.lastWorld;
          inst.root.position.set(w.x, w.y - inst.footOffset, w.z);
          if (prev) {
            const dx = w.x - prev.x;
            const dz = w.z - prev.z;
            const dist = Math.hypot(dx, dz);
            if (dist > 0.5) {
              const target = Math.atan2(dx, dz);
              let d = target - inst.yaw;
              d = Math.atan2(Math.sin(d), Math.cos(d));
              inst.yaw += d * Math.min(1, playbackDt * 10);
              inst.root.rotation.y = inst.yaw;
              const speed = dist / Math.max(playbackDt, 1e-3);
              setMoving(inst, speed > WALK_SPEED);
            } else {
              setMoving(inst, false);
            }
          }
          if (!inst.lastWorld) inst.lastWorld = new THREE.Vector3();
          inst.lastWorld.set(w.x, w.y, w.z);
        }

        const deathT = deathTimes.get(inst.playerId);
        const alive = deathT === undefined || t < deathT;
        if (alive !== inst.alive) {
          inst.alive = alive;
          inst.root.visible = alive;
          if (!alive) setMoving(inst, false);
        }
        inst.labelWorld.set(
          inst.root.position.x,
          inst.root.position.y + inst.footOffset + AGENT_HEIGHT + 14,
          inst.root.position.z
        );
      }

      // pre-aim rays: one line per living player with a known aim vector
      const vs = showAimRaysRef.current ? sampleViews(tl, t) : null;
      if (vs) {
        const attr = ensureRayCapacity(players.length);
        const arr = attr.array as Float32Array;
        let seg = 0;
        for (let i = 0; i < players.length; i++) {
          const vx = vs[i * 2];
          const vy = vs[i * 2 + 1];
          const inst = playerInsts.get(players[i].player_id);
          if (vx == null || vy == null || !inst || !inst.alive) continue;
          const mag = Math.hypot(vx, vy);
          const gx = pos[i * 2];
          const gy = pos[i * 2 + 1];
          if (mag < 1e-4 || gx == null || gy == null) continue;
          // probe two grid points so every gridToWorld affine branch is honoured
          const w0 = gridToWorld(gx, gy, envelopeRef.current, fitNow);
          const w1 = gridToWorld(
            gx + (vx / mag) * 10,
            gy + (vy / mag) * 10,
            envelopeRef.current,
            fitNow
          );
          const dx = w1.x - w0.x;
          const dz = w1.z - w0.z;
          const dm = Math.hypot(dx, dz);
          if (dm < 1e-6) continue;
          const sx = w0.x;
          const sy = w0.y + AGENT_HEIGHT * 0.75;
          const sz = w0.z;
          const o = seg * 6;
          arr[o] = sx;
          arr[o + 1] = sy;
          arr[o + 2] = sz;
          arr[o + 3] = sx + (dx / dm) * RAY_LEN;
          arr[o + 4] = sy;
          arr[o + 5] = sz + (dz / dm) * RAY_LEN;
          seg++;
        }
        if (seg > 0) {
          attr.needsUpdate = true;
          aimRays.geometry.setDrawRange(0, seg * 2);
          aimRays.visible = true;
        } else {
          aimRays.visible = false;
        }
      } else {
        aimRays.visible = false;
      }

      // spawn event markers the playhead has just crossed
      const evs = tl.events;
      while (markerCursor < evs.length && evs[markerCursor].t <= t) {
        const ev = evs[markerCursor];
        if (t - ev.t <= MARKER_LAG_S) spawnMarker(ev, t);
        markerCursor++;
      }
      updateMarkers(t);
    };

    // ---- callout names ---------------------------------------------------
    /** Pin the callout names to their spots; hide the ones that collide. */
    const placeLabels = () => {
      const items = labelItemsRef.current;
      if (!items.length) return;
      // Toggle hides only the map location names (player names live in the
      // separate hud layer and are never touched here).
      if (!showCalloutNamesRef.current) {
        for (const it of items) it.el.style.display = "none";
        return;
      }
      const { w, h } = viewSizeRef.current;
      const shown: number[][] = [];
      for (const it of items) {
        _lv.copy(it.world).project(camera);
        const el = it.el;
        if (_lv.z > 1 || Math.abs(_lv.x) > 1.05 || Math.abs(_lv.y) > 1.05) {
          el.style.display = "none";
          continue;
        }
        const x = (_lv.x * 0.5 + 0.5) * w;
        const y = (-_lv.y * 0.5 + 0.5) * h;
        const r = [x - it.w / 2, y - it.h / 2, x + it.w / 2, y + it.h / 2];
        let clash = false;
        for (const s of shown) {
          if (r[0] < s[2] && r[2] > s[0] && r[1] < s[3] && r[3] > s[1]) {
            clash = true;
            break;
          }
        }
        if (clash) {
          el.style.display = "none";
          continue;
        }
        shown.push(r);
        el.style.display = "block";
        el.style.transform =
          `translate(-50%,-50%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      }
    };

    /** Project player names and event markers (world points are kept live). */
    const placeHud = () => {
      const { w, h } = viewSizeRef.current;
      const place = (el: HTMLElement, world: THREE.Vector3, show: boolean) => {
        if (!show) {
          el.style.display = "none";
          return;
        }
        _lv.copy(world).project(camera);
        if (_lv.z > 1 || Math.abs(_lv.x) > 1.1 || Math.abs(_lv.y) > 1.1) {
          el.style.display = "none";
          return;
        }
        const x = (_lv.x * 0.5 + 0.5) * w;
        const y = (-_lv.y * 0.5 + 0.5) * h;
        el.style.display = "block";
        el.style.transform =
          `translate(-50%,-50%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      };
      playerInsts.forEach((inst) => {
        place(inst.label, inst.labelWorld, inst.alive);
      });
      for (const m of markers) {
        place(m.el, m.world, true);
      }
    };

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      frameCount++;
      const dt = Math.min(0.1, clock.getDelta());
      mixerRef.current.forEach((mixer) => mixer.update(dt));
      controls.update();

      const tl = activeTlRef.current;
      if (tl) {
        const playbackDt = dt * PLAYBACK_SPEED * speedRef.current;
        if (playingRef.current && !endedRef.current) {
          playheadRef.current += playbackDt;
          if (playheadRef.current >= tl.duration_s) {
            playheadRef.current = tl.duration_s;
            endedRef.current = true;
            onRoundEndRef.current?.();
          }
        }
        const t = playheadRef.current;
        playerInsts.forEach((inst) => inst.mixer?.update(playbackDt));
        updateRound(tl, t, playbackDt);
        progressAcc += dt;
        if (progressAcc >= 0.25) {
          progressAcc = 0;
          onProgressRef.current?.(t / Math.max(0.001, tl.duration_s));
        }
      }

      // world units per pixel at distance 1: keeps the cut-away's edge line
      // about two pixels wide at any zoom, as callouts.io draws it
      calloutsRef.current?.setPixelScale(
        (2 * Math.tan((camera.fov * Math.PI) / 360)) /
          (renderer.domElement.height / renderer.getPixelRatio())
      );
      placeLabels();
      placeHud();
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      const el = containerRef.current;
      if (!el) return;
      const { width, height } = el.getBoundingClientRect();
      viewSizeRef.current = { w: width, h: height };
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    onResize();
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointerup", endGrab);
      canvas.removeEventListener("pointerdown", startGrab);
      canvas.removeEventListener("mousedown", blockMiddle);
      canvas.removeEventListener("pointercancel", endGrab);
      canvas.removeEventListener("pointerleave", endGrab);
      canvas.classList.remove("map3d-canvas", "is-grabbing");
      cancelAnimationFrame(frameId);
      controls.dispose();
      controlsRef.current = null;
      gridRef.current = null;
      playbackRef.current = null;
      clearMarkers();
      clearPlayers();
      ringGeo.dispose();
      aimRays.geometry.dispose();
      aimRayMat.dispose();
      delete (window as unknown as Record<string, unknown>).__map3d;
      renderer.dispose();
      // StrictMode runs this effect twice; without removing the canvas the
      // first (frozen) one stays in the flow and covers/pushes the live one.
      renderer.domElement.remove();
    };
  }, []);

  // --- GRID telemetry envelope (needed to project positions) --------------
  useEffect(() => {
    let cancelled = false;
    getMaps()
      .then((maps) => {
        if (cancelled) return;
        const m = maps.find(
          (x) => x.map_id.toLowerCase() === mapId.toLowerCase()
        );
        if (m && m.grid_min && m.grid_max) {
          setEnvelope({ min: m.grid_min, max: m.grid_max });
        } else {
          console.warn(`No GRID bounds for map ${mapId}`, maps);
          setEnvelope(null);
        }
      })
      .catch((err) => console.warn("Failed to load map bounds", err));
    return () => {
      cancelled = true;
    };
  }, [mapId]);

  // --- load + fit the map (callouts format first, GLB as fallback) --------
  useEffect(() => {
    if (!scene) return;
    let cancelled = false;

    // a fresh map starts covered again: the old geometry is torn down below
    // and nothing of the swap may be visible while the new one loads
    setMapState("loading");
    setRevealed(false);

    // Drop the previous map before loading the new one - including any
    // replay agents pinned to the old map's coordinates.
    playbackRef.current?.clearPlayers();
    playbackRef.current?.reset(null);
    if (mapRootRef.current) {
      scene.remove(mapRootRef.current);
      mapRootRef.current = null;
    }
    calloutsRef.current?.dispose();
    calloutsRef.current = null;
    setFit(null);
    setHasCut(false);
    setCutAbove(false);
    setCalloutsMeta(null);

    const fitRoot = (
      root: THREE.Group,
      gridToSource?: (gx: number, gy: number) => { x: number; z: number }
    ) => {
      scene.add(root);
      mapRootRef.current = root;
      try {
        const fitted = fitLevel(root, gridToSource);
        setFit(fitted);
        if (!cancelled) setMapState("ready");
        if (gridRef.current) {
          if (gridToSource) {
            // Callouts maps are complete, self-contained worlds - the debug
            // grid only z-fights through their floors, so drop it (this also
            // matches callouts.io, which shows no grid).
            gridRef.current.visible = false;
          } else {
            // The grid plane sits at y=0, which is *inside* the map (typical
            // floor height) - sink it under the whole footprint.
            gridRef.current.visible = true;
            gridRef.current.position.y = fitted.box.min.y - 20;
          }
        }
        console.info(
          "[Map3D] fit " +
            JSON.stringify({
              scale: +fitted.scale.toFixed(5),
              halfX: +fitted.halfX.toFixed(1),
              halfZ: +fitted.halfZ.toFixed(1),
              boxMin: fitted.box.min.toArray().map((v) => +v.toFixed(1)),
              boxMax: fitted.box.max.toArray().map((v) => +v.toFixed(1)),
              hasHeightField: !!fitted.heightField,
            })
        );
      } catch (err) {
        console.warn("Map fit failed", err);
        if (!cancelled) setMapState("failed");
      }
    };

    const loadGlb = () => {
      const loader = new GLTFLoader();
      loader.load(
        `/models/Maps/${mapId}.glb`,
        (gltf) => {
          if (cancelled) {
            disposeTree(gltf.scene);
            return;
          }
          const mapMesh = gltf.scene;
          mapMesh.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });

          // Wrap in a group so the fit transform never fights the GLB's own.
          const root = new THREE.Group();
          root.name = `map_${mapId}`;
          root.add(mapMesh);
          fitRoot(root);
        },
        undefined,
        (err) => {
          console.warn(`Map GLB not found: /models/Maps/${mapId}.glb`, err);
          // nothing to place: lift the gate on the bare grid instead of
          // trapping the workspace behind an endless spinner
          if (!cancelled) setMapState((s) => (s === "loading" ? "failed" : s));
        }
      );
    };

    if (hasCalloutsMap(mapId)) {
      loadCalloutsMap(mapId)
        .then((handle) => {
          if (cancelled) {
            handle.dispose();
            return;
          }
          calloutsRef.current = handle;
          setCalloutsMeta(handle.meta);
          setHasCut(handle.meta.levels.length > 0);
          fitRoot(handle.root, handle.gridToSource);
        })
        .catch((err) => {
          console.warn(`Callouts map failed for ${mapId}, trying GLB`, err);
          if (!cancelled) loadGlb();
        });
    } else {
      loadGlb();
    }

    return () => {
      cancelled = true;
      calloutsRef.current?.dispose();
      calloutsRef.current = null;
    };
  }, [scene, mapId]);

  // --- reveal gate: lift the cover one *painted* frame after the map settles
  // The overlay must not drop on the same commit that places the geometry -
  // that is exactly the half-loaded frame the loader exists to hide.
  useEffect(() => {
    if (mapState === "loading") {
      setRevealed(false);
      return;
    }
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setRevealed(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [mapState]);

  // a hung asset request must never wedge the workspace behind the cover
  useEffect(() => {
    if (mapState !== "loading") return;
    const t = window.setTimeout(
      () => setMapState((s) => (s === "loading" ? "failed" : s)),
      20000
    );
    return () => window.clearTimeout(t);
  }, [mapState]);

  // --- cut-away: hide everything above the current level's head height ----
  // The level's height is quoted in the model frame (the geometry is built as
  // porg + decoded, and fitLevel then re-centres it on its own ground
  // median), so it has to come through meta.porg first. Skipping that put the
  // cut at floor height and took the floor - and the agents standing on it -
  // with it.
  useEffect(() => {
    const handle = calloutsRef.current;
    if (!handle || !fit) return;
    const level = handle.meta.levels[0];
    if (cutAbove && level) {
      const srcY = level.z + level.head - handle.meta.porg[2]; // source frame, Y up
      handle.setCutWorld((srcY - fit.groundY) * fit.scale, fit.scale);
    } else {
      handle.setCutWorld(null);
    }
  }, [cutAbove, fit, mapId]);

  // --- callout names (A Site, Mid, Vent, ...) -----------------------------
  // map.json ships them as radar pixels with a level and a colour; they are
  // pinned to their spot in the world and projected every frame, the way
  // callouts.io's own label layer does.
  useEffect(() => {
    const layer = labelsRef.current;
    if (!layer) return;
    layer.innerHTML = "";
    labelItemsRef.current = [];
    if (!calloutsMeta || !fit) return;

    const porg = calloutsMeta.porg;
    // Bigger callouts first: when two names would collide, the area keeps it.
    const labels = [...calloutsMeta.labels].sort(
      (a, b) => (b.area_m2 ?? 0) - (a.area_m2 ?? 0)
    );

    for (const l of labels) {
      const level = calloutsMeta.levels[l.level] ?? calloutsMeta.levels[0];
      if (!level) continue;
      const m = radarToModel(calloutsMeta, l.xy[0], l.xy[1]);
      // model frame (z up) -> source frame -> world, same path as the fit
      const world = new THREE.Vector3(
        (m.x - porg[0] - fit.origin.x) * fit.scale,
        (level.z - porg[2] - fit.origin.y) * fit.scale,
        (porg[1] - m.y - fit.origin.z) * fit.scale
      );

      const el = document.createElement("span");
      el.textContent = l.name;
      el.style.position = "absolute";
      el.style.left = "0";
      el.style.top = "0";
      el.style.padding = "2px 7px";
      el.style.borderRadius = "999px";
      el.style.background = "rgba(8, 10, 14, 0.72)";
      el.style.border = `1px solid ${l.col}66`;
      el.style.color = l.col;
      el.style.font = "600 11px/1.35 ui-sans-serif, system-ui, sans-serif";
      el.style.letterSpacing = "0.06em";
      el.style.textTransform = "uppercase";
      el.style.whiteSpace = "nowrap";
      el.style.pointerEvents = "none";
      el.style.willChange = "transform";
      el.style.textShadow = "0 1px 2px rgba(0, 0, 0, 0.9)";
      layer.appendChild(el);

      labelItemsRef.current.push({
        el,
        world,
        w: el.offsetWidth,
        h: el.offsetHeight,
      });
    }

    return () => {
      layer.innerHTML = "";
      labelItemsRef.current = [];
    };
  }, [calloutsMeta, fit]);

  // --- replay: (re)start when a new round's data lands --------------------
  useEffect(() => {
    // A gap between two rounds (the next timeline is still in flight) must not
    // wipe the scene: agents would pop back to life and markers vanish for a
    // moment. Anything else - a new round, or a map with no replay - resets.
    if (!activeTl && replayAvailable) return;
    playbackRef.current?.reset(activeTl);
  }, [activeTl, replayAvailable]);

  // --- hand tool: left-drag pans while the toggle is on -------------------
  // (right-drag always pans, wheel zooms to the cursor)
  useEffect(() => {
    const c = controlsRef.current;
    if (!c) return;
    c.mouseButtons.LEFT = panMode ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    (c.domElement as HTMLElement).style.cursor = panMode ? "grab" : "";
  }, [panMode, scene]);

  // --- scrub: the round's time slider ------------------------------------
  useEffect(() => {
    if (!seek) return;
    playbackRef.current?.seek(seek.t);
  }, [seek]);

  // Pressing play while parked at the round's end starts it over.
  useEffect(() => {
    if (playing && activeTl && endedRef.current) {
      playbackRef.current?.restart();
    }
  }, [playing, activeTl]);

  // --- agent models (heatmap fallback; the replay drives its own) ---------
  useEffect(() => {
    if (!scene || !fit || (!envelope && !fit.project)) return;

    const dropLegacyAgents = () => {
      agentModelRef.current.forEach((model) => {
        scene!.remove(model);
        disposeTree(model);
      });
      agentModelRef.current.clear();
      mixerRef.current.clear();
    };

    // The replay owns the scene's agents on any map that has one - including
    // the moment between two rounds while the next timeline is still loading.
    if (replayAvailable) {
      dropLegacyAgents();
      return;
    }

    let cancelled = false;
    const loader = new GLTFLoader();
    dropLegacyAgents();

    agents.forEach((agent) => {
      const idlePath = agentIdlePath(agent.agentId);
      if (!idlePath) return;

      loader.load(
        idlePath,
        (gltf) => {
          if (cancelled) {
            disposeTree(gltf.scene);
            return;
          }
          const model = gltf.scene;
          model.name = `agent_${agent.agentId}`;

          const pos = gridToWorld(
            agent.position.x,
            agent.position.y,
            envelope,
            fit
          );
          // Normalise every agent to the same on-screen height, whatever the
          // source GLB's native units happen to be. Measure the box at the
          // origin: including `pos` would fold the ground height into the
          // feet-nudge below and, with a metres-scale factor (s ~ 38), launch
          // the model thousands of units into the air.
          const box = new THREE.Box3().setFromObject(model);
          const h = box.max.y - box.min.y;
          if (h > 0.0001) {
            const s = AGENT_HEIGHT / h;
            model.scale.setScalar(s);
            // put the model's feet exactly on the sampled ground
            model.position.set(pos.x, pos.y - box.min.y * s, pos.z);
          } else {
            model.position.set(pos.x, pos.y, pos.z);
          }

          if (agent.aimVector) {
            const target = new THREE.Vector3(
              pos.x + agent.aimVector.x * 100,
              pos.y,
              pos.z + agent.aimVector.y * 100
            );
            model.lookAt(target);
          }

          model.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });

          const mixer = new THREE.AnimationMixer(model);
          if (gltf.animations && gltf.animations.length > 0) {
            mixer.clipAction(gltf.animations[0]).play();
          }

          agentModelRef.current.set(agent.agentId, model);
          mixerRef.current.set(agent.agentId, mixer);
          scene.add(model);
        },
        undefined,
        () => {
          /* agent pack missing for this id - skip silently */
        }
      );
    });

    return () => {
      cancelled = true;
    };
  }, [agents, fit, envelope, scene, replayAvailable]);

  // --- heatmap layer ------------------------------------------------------
  const heatmapObjRef = useRef<THREE.Points | null>(null);
  /** mirror of showHeat readable from the build effect without re-building
   * the point cloud every time the toggle flips */
  const showHeatRef = useRef(true);
  useEffect(() => {
    showHeatRef.current = showHeat;
    if (heatmapObjRef.current) heatmapObjRef.current.visible = showHeat;
  }, [showHeat]);

  useEffect(() => {
    if (!scene) return;
    if (heatmapObjRef.current) {
      scene.remove(heatmapObjRef.current);
      heatmapObjRef.current.geometry.dispose();
      (heatmapObjRef.current.material as THREE.Material).dispose();
      heatmapObjRef.current = null;
    }

    // The replay is the analysis while it runs; static cast dots would just
    // clutter it. While paused they come back as an overview of where utility
    // lands across the match.
    if (!fit || (!envelope && !fit.project) || heatmapPoints.length === 0)
      return;
    if (playing) return;

    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const colors: number[] = [];

    // Telemetry occasionally carries a cast a few metres off the playable
    // footprint (0.26% of Bind's, none on Ascent/Haven). Anything that
    // projects outside the fitted map box would render as a floating dot in
    // the void, so drop it here rather than in the API (which has no map
    // frame to test against).
    const margin = 40;
    const minX = fit.box.min.x - margin;
    const maxX = fit.box.max.x + margin;
    const minZ = fit.box.min.z - margin;
    const maxZ = fit.box.max.z + margin;

    // Percentile-rank normalisation. Raw counts are brutally skewed (Ascent's
    // busiest cell holds 253 rounds, the median holds 2), so any max-based
    // ramp squashes the bulk of the map into the coldest colour: measured,
    // log1p/max put 8,000 of 11,783 dots in cyan and only 30 in yellow/red.
    // Ranking spreads cells evenly across the whole ramp, is scale-free
    // across maps, and ties (thousands of count-1 cells) share one colour
    // via the tie-group's average rank.
    // The API returns cells hottest-first; overlapping points blend in draw
    // order, so painting cold cells last floods the hot spots (spawn chokes,
    // plant sites) under blue. Ascending order keeps the hot cells on top.
    const ordered = [...heatmapPoints].sort(
      (a, b) => (a.round_count || 0) - (b.round_count || 0)
    );
    const nOrdered = ordered.length;

    for (let i = 0; i < nOrdered; ) {
      let j = i;
      const count = ordered[i].round_count || 0;
      while (j < nOrdered && (ordered[j].round_count || 0) === count) j++;
      const t = nOrdered > 1 ? (i + j - 1) / 2 / (nOrdered - 1) : 0;
      const [r, g, b] = heatColor(t);

      for (let k = i; k < j; k++) {
        const p = ordered[k];
        const pos = gridToWorld(p.x, p.y, envelope, fit);
        if (pos.x < minX || pos.x > maxX || pos.z < minZ || pos.z > maxZ)
          continue;
        // Lift off the floor a little so points never z-fight with the terrain.
        positions.push(pos.x, pos.y + 8, pos.z);
        colors.push(r, g, b);
      }
      i = j;
    }

    if (positions.length === 0) return;

    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3)
    );
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      // ~4px dots at the default camera distance read as noise; 150 lands
      // around 10px so overlapping casts blend into a proper heat field
      // without burying the floor texture underneath.
      size: 150,
      map: getDotTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      sizeAttenuation: true,
      depthWrite: false,
      // The packed maps are full 3D worlds: from the top-angle camera every
      // roof, rafter and upper deck sits in front of the floor casts behind
      // it (measured: only ~7% of dots clear the depth test), so the overlay
      // draws on top of the geometry the way callouts.io's radar does.
      depthTest: false,
    });

    const heatmap = new THREE.Points(geometry, material);
    heatmap.name = "heatmap_layer";
    heatmap.visible = showHeatRef.current;
    heatmap.renderOrder = 10;
    scene.add(heatmap);
    heatmapObjRef.current = heatmap;
  }, [heatmapPoints, fit, envelope, scene, playing]);

  return (
    <>
      <div
        ref={containerRef}
        className="absolute inset-0 w-full h-full bg-gray-950"
      />
      {/* callout names, pinned to their spot on the map (see the effect above) */}
      <div
        ref={labelsRef}
        className="absolute inset-0 z-30 overflow-hidden pointer-events-none"
      />
      {/* player names + event markers for the round replay */}
      <div
        ref={hudRef}
        className="absolute inset-0 z-30 overflow-hidden pointer-events-none"
      />
      {/* below the top search bar + focus chip (TopSearch sits at top-3) */}
      <div className="absolute top-28 left-1/2 -translate-x-1/2 z-40 ws-bar">
        <div className="ws-row seg">
          <button
            onClick={() => setPanMode((v) => !v)}
            className={"ws-btn" + (panMode ? " is-on" : "")}
            title="Hand tool: drag with the left mouse button to move the view (right-drag always pans, wheel zooms)"
          >
            {panMode ? "Pan: on" : "Pan: off"}
          </button>
          <button
            onClick={() => setShowCalloutNames((v) => !v)}
            className={"ws-btn" + (showCalloutNames ? " is-on" : "")}
            title="Show or hide map location names (A Site, Mid, ...). Player names are not affected."
          >
            {showCalloutNames ? "Locations: on" : "Locations: off"}
          </button>
          <button
            onClick={() => setShowAimRays((v) => !v)}
            className={"ws-btn" + (showAimRays ? " is-on" : "")}
            title="Draw each player's last known aim direction as a ray (from ability-cast telemetry)"
          >
            {showAimRays ? "Pre-aim: on" : "Pre-aim: off"}
          </button>
          <button
            onClick={() => setShowHeat((v) => !v)}
            className={"ws-btn" + (showHeat ? " is-on" : "")}
            title="Show or hide the ability heat overlay (cast locations)"
          >
            {showHeat ? "Heat: on" : "Heat: off"}
          </button>
          {hasCut && (
            <button
              onClick={() => setCutAbove((v) => !v)}
              className={"ws-btn" + (cutAbove ? " is-on" : "")}
              title="Hide everything above head height on the current level"
            >
              {cutAbove ? "Cut away: on" : "Cut away: off"}
            </button>
          )}
        </div>
      </div>

      {/* the workspace never presents a half-built scene: this cover stays
          down until the map has been fitted and actually painted */}
      {!revealed && (
        <div className="ws-loading" role="status" aria-live="polite">
          <div className="ws-loading-inner">
            <span className="ws-loading-ring" aria-hidden="true" />
            <span className="ws-loading-text">Loading map</span>
            <span className="ws-loading-sub">{mapId}</span>
          </div>
        </div>
      )}
    </>
  );
};

export default Map3D;
