import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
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
import { getMaps } from "@/lib/api";
import { agentIdlePath, agentWalkPath, agentAimPath } from "@/lib/models";

interface Map3DProps {
  mapId: string;
  agents: any[]; // { agentId, position, animation, aimVector }
  heatmapPoints: any[];
  selectedAgentId?: string;
}

/** Target height of an agent model, in fitted world units. */
const AGENT_HEIGHT = 70;

const Map3D: React.FC<Map3DProps> = ({
  mapId,
  agents,
  heatmapPoints,
  selectedAgentId,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<THREE.Scene | null>(null);
  const [fit, setFit] = useState<MapFit | null>(null);
  const [envelope, setEnvelope] = useState<GridEnvelope | null>(null);
  // Store animation mixers per agent for updates
  const mixerRef = useRef<Map<string, THREE.AnimationMixer>>(new Map());
  const agentModelRef = useRef<Map<string, THREE.Group>>(new Map());
  const mapRootRef = useRef<THREE.Group | null>(null);

  // --- scene / renderer / animation loop (created once) -------------------
  useEffect(() => {
    if (!containerRef.current) return;

    const scene = createScene();
    const camera = createCamera();
    const renderer = createRenderer(containerRef.current);
    const { ambient, dirLight } = createLights();

    scene.add(ambient, dirLight);
    scene.add(createGridHelper());

    setScene(scene);

    let frameId = 0;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const delta = 0.016; // approx 60fps
      mixerRef.current.forEach((mixer) => mixer.update(delta));
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      const el = containerRef.current;
      if (!el) return;
      const { width, height } = el.getBoundingClientRect();
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    onResize();
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      cancelAnimationFrame(frameId);
      renderer.dispose();
      // StrictMode runs this effect twice; without removing the canvas the
      // first (frozen) one stays in the flow and covers/pushes the live one.
      renderer.domElement.remove();
    };
  }, []);

  // --- GRID telemetry envelope (needed to project positions) --------------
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

  // --- load + fit the map GLB --------------------------------------------
  useEffect(() => {
    if (!scene) return;
    let cancelled = false;

    // Drop the previous map before loading the new one.
    if (mapRootRef.current) {
      scene.remove(mapRootRef.current);
      mapRootRef.current = null;
    }
    setFit(null);

    const loader = new GLTFLoader();
    loader.load(
      `/models/Maps/${mapId}.glb`,
      (gltf) => {
        if (cancelled) {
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
        scene.add(root);
        mapRootRef.current = root;

        try {
          const fitted = fitLevel(root);
          setFit(fitted);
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
        }
      },
      undefined,
      (err) => console.warn(`Map GLB not found: /models/Maps/${mapId}.glb`, err)
    );

    return () => {
      cancelled = true;
    };
  }, [scene, mapId]);

  // --- agent models -------------------------------------------------------
  useEffect(() => {
    if (!scene || !fit || !envelope) return;
    const loader = new GLTFLoader();

    agentModelRef.current.forEach((model) => scene.remove(model));
    agentModelRef.current.clear();
    mixerRef.current.clear();

    agents.forEach((agent) => {
      const idlePath = agentIdlePath(agent.agentId);
      const walkPath = agentWalkPath(agent.agentId);
      const aimPath = agentAimPath(agent.agentId);
      if (!idlePath) return;

      loader.load(idlePath, (gltf) => {
        const model = gltf.scene;
        model.name = `agent_${agent.agentId}`;

        const pos = gridToWorld(
          agent.position.x,
          agent.position.y,
          envelope,
          fit
        );
        model.position.set(pos.x, pos.y, pos.z);

        // Normalise every agent to the same on-screen height, whatever the
        // source GLB's native units happen to be.
        const box = new THREE.Box3().setFromObject(model);
        const h = box.max.y - box.min.y;
        if (h > 0.0001) {
          const s = AGENT_HEIGHT / h;
          model.scale.setScalar(s);
          // setFromObject measured the unscaled model, so feet stay at pos.y
          // only if the model's origin is at its feet; nudge if it is centred.
          if (box.min.y < -0.001) {
            model.position.y -= box.min.y * s;
          }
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
        const clips: { [key: string]: THREE.AnimationClip } = {};
        if (gltf.animations && gltf.animations.length > 0) {
          clips.idle = gltf.animations[0];
        }

        const loadAnim = (path: string, key: string) => {
          if (!path) return;
          loader.load(
            path,
            (gltfAnim) => {
              if (gltfAnim.animations && gltfAnim.animations.length > 0) {
                clips[key] = gltfAnim.animations[0];
                if (key === "idle" && !clips.idle) {
                  clips.idle = gltfAnim.animations[0];
                }
              }
            },
            undefined,
            () => {
              // Not every agent ships every animation clip (e.g. _Aim_Operator
              // only exists for a few agents) - fall back to idle silently.
            }
          );
        };

        loadAnim(walkPath, "walk");
        loadAnim(aimPath, "aim");

        if (clips.idle) {
          mixer.clipAction(clips.idle).play();
        }

        agentModelRef.current.set(agent.agentId, model);
        mixerRef.current.set(agent.agentId, mixer);
        scene.add(model);
      });
    });
  }, [agents, fit, envelope, scene]);

  // --- heatmap layer ------------------------------------------------------
  useEffect(() => {
    if (!scene) return;
    scene.children
      .filter((c) => c.name === "heatmap_layer")
      .forEach((c) => scene.remove(c));

    if (!fit || !envelope || heatmapPoints.length === 0) return;

    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const colors: number[] = [];

    heatmapPoints.forEach((p) => {
      const pos = gridToWorld(p.x, p.y, envelope, fit);
      // Lift off the floor a little so points never z-fight with the terrain.
      positions.push(pos.x, pos.y + 8, pos.z);

      const intensity = Math.min(1, p.intensity || 0.5);
      colors.push(intensity, 1 - intensity, 0.2);
    });

    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3)
    );
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: 80,
      vertexColors: true,
      transparent: true,
      opacity: 0.75,
      sizeAttenuation: true,
      depthWrite: false,
    });

    const heatmap = new THREE.Points(geometry, material);
    heatmap.name = "heatmap_layer";
    scene.add(heatmap);
  }, [heatmapPoints, fit, envelope, scene]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 w-full h-full bg-gray-950"
    />
  );
};

export default Map3D;
