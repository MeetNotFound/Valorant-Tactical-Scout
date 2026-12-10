/**
 * Loads a map in callouts.io's packed format (model.json + model.bin.gz +
 * texture sheets) straight into a three.js scene.
 *
 * Their data format is decoded locally (see ./decode.ts) and rendered by a
 * ShaderMaterial that follows their fragment shader (view3d.js) closely:
 *
 *   - albedo comes from one of four GPU texture arrays, sampled with an
 *     integer layer (sampler2DArray), then linearised together with the
 *     per-vertex colour: pow(tex * vcol, 2.2),
 *   - light is their sky-dome + sun + baked sky-occlusion model (no scene
 *     lights reach this mesh - Ascent has no lamp pass, lit.lights = 0),
 *   - the picture is finished with their exposure and tone curve, so the
 *     look matches callouts.io rather than three.js's defaults,
 *   - "cut away above level" discards everything over the level's floor plus
 *     head height and shades what is left as a drawn section.
 *
 * Assets live under /models/callouts/<Map>/ (served from Models/callouts on
 * the host) because callouts.io sends no CORS header - the files must be
 * fetched from our own origin.
 */
import * as THREE from "three";
import { decodeModel } from "./decode";

const BASE = "/models/callouts";

/** Maps with local callouts assets. Everything else falls back to the GLB. */
const AVAILABLE = new Set([
  "Ascent",
  "Bind",
  "Haven",
  "Split",
  "Icebox",
  "Breeze",
  "Fracture",
  "Pearl",
  "Lotus",
  "Sunset",
  "Abyss",
  "Corrode",
]);

/**
 * GRID telemetry (game centimetres) -> the map's model frame (game metres),
 * i.e. mx = gx * sx + ox, my = gy * sy + oy.
 *
 * Calibrated by scoring every live heatmap point against walk.bin's
 * walkable cells: this mapping lands 97.5% of Ascent's points on floor,
 * while the next-best of the 8 axis candidates reaches 65% (random
 * placement scores ~16%). The near-zero offset confirms the callouts model
 * is built in the game's own frame.
 *
 * All 12 maps were re-run through the same search (calibrate.mjs): every
 * map chose the identical orientation (no swap, sx=+0.01, sy=-0.01) with
 * sub-2 m offsets and 0.73-0.99 hit rates (Corrode 0.928), so the game
 * frame really is shared. Per-map offsets are the measured best (±0.25 m
 * grid).
 */
const GRID_AFFINE: Record<string, [number, number, number, number]> = {
  ascent: [0.01, -0.01, 0.61, -0.62],
  bind: [0.01, -0.01, 0.5, -0.5],
  haven: [0.01, -0.01, 1.0, -0.5],
  split: [0.01, -0.01, 0.5, -0.5],
  icebox: [0.01, -0.01, 0.5, -0.5],
  breeze: [0.01, -0.01, 0.5, -0.5],
  fracture: [0.01, -0.01, 0.25, -0.5],
  pearl: [0.01, -0.01, 0.5, -0.75],
  lotus: [0.01, -0.01, 1.5, 0.0],
  sunset: [0.01, -0.01, 0.5, -0.5],
  abyss: [0.01, -0.01, 0.0, -0.5],
  corrode: [0.01, -0.01, 0.5, -0.5],
};

export function hasCalloutsMap(mapId: string): boolean {
  return AVAILABLE.has(mapId);
}

interface TexInfo {
  sizes: number[];
  count: number[];
  /** [class, firstTile, tileCount, jpg, maskPng|0, tilesPerRow] */
  pages: Array<[number, number, number, string, string | 0, number]>;
  /** 3 bytes per layer: [class, tile & 0xff, tile >> 8] */
  lay: number[];
}

interface ModelJson {
  grid: number;
  gridz: number;
  /** world-space origin added to every decoded position (world = porg + P*g) */
  porg: [number, number, number];
  nv: number;
  ni: number;
  layers: number;
  /** truthy when the model marks one-sided wall panels ("sheets") */
  sheets?: number;
  cut?: number[];
  tex: TexInfo;
}

export interface CalloutsLevel {
  index: number;
  z: number;
  name: string;
  head: number;
  area_m2: number;
}

export interface CalloutsPoint {
  k: string;
  xy: [number, number];
  z: number;
  g?: string;
}

export interface CalloutsLabel {
  name: string;
  xy: [number, number];
  level: number;
  col: string;
  /** floor area in m2 - bigger callouts keep their name when labels overlap */
  area_m2?: number;
}

export interface CalloutsWalk {
  R: number;
  RZ: number;
  x0: number;
  y0: number;
  z0: number;
  nx: number;
  ny: number;
  n: number;
}

export interface CalloutsMeta {
  mapId: string;
  /** radar image size in pixels */
  size: [number, number];
  mPerPx: number;
  /** [x, y, ...] model-frame metres of radar pixel (0, 0) - see radarToModel */
  world: number[];
  /**
   * model.json's origin: the model-frame metres of the decoded positions'
   * own zero. The geometry omits it (fitLevel re-centres anyway), so anything
   * quoted in the model frame - a level's height, a label's spot - has to
   * have it subtracted to land on the geometry:
   *   source = (mx - porg[0], mz - porg[2], porg[1] - my)   // three Y-up
   */
  porg: [number, number, number];
  levels: CalloutsLevel[];
  points: CalloutsPoint[];
  labels: CalloutsLabel[];
  walk: CalloutsWalk | null;
}

/** map.json as written on disk (snake_case keys). */
interface RawMapJson {
  size: [number, number];
  m_per_px?: number;
  world?: number[];
  levels?: CalloutsLevel[];
  points?: CalloutsPoint[];
  labels?: CalloutsLabel[];
  walk?: CalloutsWalk | null;
  wallcol?: number[];
  floorcol?: number[];
}

export interface CalloutsMapHandle {
  /** already named `map_<id>`; hand straight to fitLevel() */
  root: THREE.Group;
  meta: CalloutsMeta;
  /**
   * GRID (game cm) -> the loader's source frame. Pass to fitLevel() to get a
   * calibrated MapFit.project; undefined until a map's affine is recorded.
   */
  gridToSource?: (gx: number, gy: number) => { x: number; z: number };
  /**
   * Cut everything above this world Y (three.js, Y up); null disables.
   * `metre` is the fit's scale - world units per metre - so the section's
   * depth cues (metres in callouts.io's shader) come out at the right size.
   */
  setCutWorld: (worldY: number | null, metre?: number) => void;
  /** world units per pixel at distance 1; drives the cut edge line's width */
  setPixelScale: (px: number) => void;
  dispose: () => void;
}

const DS = (globalThis as unknown as {
  DecompressionStream?: new (format: string) => TransformStream;
}).DecompressionStream;

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return (await res.json()) as T;
}

async function fetchBinary(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const raw = new Uint8Array(await res.arrayBuffer());
  if (raw[0] === 0x1f && raw[1] === 0x8b && DS) {
    const stream = new Blob([raw]).stream().pipeThrough(new DS("gzip"));
    return await new Response(stream).arrayBuffer();
  }
  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
}

async function loadBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return createImageBitmap(await res.blob());
}

/**
 * Unpack the texture sheets into four GPU texture arrays (one per size class).
 * Pages are atlases of square tiles: tile k sits at (k % cols, k / cols) * T.
 * The alpha masks are applied only to the cut-out layers in model.cut -
 * foliage, wire, railings - everything else stays fully opaque.
 *
 * These are DataArrayTexture (sampler2DArray), not Data3DTexture: the shader
 * picks a whole slice by integer layer, exactly like their `texture(uA*, vec3(uv, tile))`.
 * A 3D texture would interpolate *between* slices at fractional z, which is
 * what made the old lookup blend two tiles together.
 */
async function buildTextureArrays(
  base: string,
  tex: TexInfo,
  cutLayers: Set<number>
): Promise<Array<THREE.DataArrayTexture | null>> {
  const lay = tex.lay;
  const cutTiles: Array<Set<number>> = [new Set(), new Set(), new Set(), new Set()];
  for (const l of cutLayers) {
    const o = l * 3;
    if (o + 1 >= lay.length) continue;
    const c = lay[o];
    if (c < 4) cutTiles[c].add(lay[o + 1]); // one byte: class, tile, grain
  }

  const data: Array<Uint8Array<ArrayBuffer> | null> = [null, null, null, null];
  for (let c = 0; c < 4; c++) {
    if (!tex.count[c]) continue;
    const sz = tex.sizes[c];
    data[c] = new Uint8Array(sz * sz * 4 * tex.count[c]);
  }

  const tileCanvas = document.createElement("canvas");
  const tileCtx = tileCanvas.getContext("2d", { willReadFrequently: true });
  const maskCanvas = document.createElement("canvas");
  const maskCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
  if (!tileCtx || !maskCtx) throw new Error("2d canvas unavailable");

  for (const pg of tex.pages) {
    const [c, first, n, file, maskf, cols] = pg;
    if (c > 3 || !data[c]) continue;
    const T = tex.sizes[c];
    tileCanvas.width = tileCanvas.height = T;
    maskCanvas.width = maskCanvas.height = T;
    const img = await loadBitmap(`${base}/${file}`);
    let mask: ImageBitmap | null = null;
    if (maskf) {
      try {
        mask = await loadBitmap(`${base}/${maskf}`);
      } catch {
        mask = null;
      }
    }
    for (let k = 0; k < n; k++) {
      const sx = (k % cols) * T;
      const sy = Math.floor(k / cols) * T;
      tileCtx.clearRect(0, 0, T, T);
      tileCtx.drawImage(img, sx, sy, T, T, 0, 0, T, T);
      const d = tileCtx.getImageData(0, 0, T, T);
      if (mask && cutTiles[c].has(first + k)) {
        maskCtx.clearRect(0, 0, T, T);
        maskCtx.drawImage(mask, sx, sy, T, T, 0, 0, T, T);
        const m = maskCtx.getImageData(0, 0, T, T).data;
        for (let i = 0; i < T * T; i++) d.data[i * 4 + 3] = m[i * 4];
      }
      data[c]!.set(d.data, (first + k) * T * T * 4);
    }
    img.close();
    if (mask) mask.close();
  }

  const out: Array<THREE.DataArrayTexture | null> = [null, null, null, null];
  for (let c = 0; c < 4; c++) {
    if (!data[c]) continue;
    const sz = tex.sizes[c];
    const t = new THREE.DataArrayTexture(data[c], sz, sz, tex.count[c]);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    out[c] = t;
  }
  return out;
}

/** 1x1x1 white slice, standing in for an array that has not arrived yet. */
function whiteArray(): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, 1);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * callouts.io's "sheet" strength (view3d.js `uSheet.y`): a map whose walls
 * and floors are one strong colour keeps less of that colour in a cut face,
 * so the section still reads. 1 = no adjustment (Ascent: mono = 0).
 */
function sheetStrength(
  wallcol: number[] | undefined,
  floorcol: number[] | undefined
): number {
  if (!wallcol || !floorcol || wallcol.length < 3 || floorcol.length < 3) return 1;
  const spread = (q: number[]) =>
    (Math.max(q[0], q[1], q[2]) - Math.min(q[0], q[1], q[2])) /
    Math.max(1, Math.max(q[0], q[1], q[2]));
  const dd =
    Math.hypot(wallcol[0] - floorcol[0], wallcol[1] - floorcol[1], wallcol[2] - floorcol[2]) / 255;
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  const mono = clamp01((Math.min(spread(wallcol), spread(floorcol)) - 0.2) / 0.12) *
    clamp01((0.3 - dd) / 0.1);
  return 1 - 0.58 * mono;
}

/**
 * callouts.io's look constants (view3d.js `K`), in their order:
 * 0 exposure, 1 film/soft mix, 2 colour strength, 3 sky strength, 4 sun gain,
 * 5 "other storeys" grey, 6 sealed-room darkening, 7 fresnel, 8 fog,
 * 9 cut-out backlight, 10 contrast, 11 sky blue, 12 cut edge line,
 * 13 cut-face colour, 14 (unused here), 15 coarse grain.
 */
const K = new Float32Array([
  1.12, 0.55, 1.06, 0.66, 1.0, 0.7, 0.1, 0.05,
  0.5, 0.5, 0.16, 1.0, 1.0, 0.85, 0.65, 0.7,
]);

const MAP_VS = /* glsl */ `
attribute vec3 aColor;
attribute float aAo;
attribute vec3 aCallout;
attribute float aMat;

varying vec3 vWorld;
varying vec3 vNorm;
varying vec2 vUv;
varying vec3 vCol;
varying float vAo;
varying vec3 vCallout;
varying float vMat;

#include <fog_pars_vertex>

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  // the fit only scales and translates, so a local normal is a world normal
  vNorm = normal;
  vUv = uv;
  vCol = aColor;
  vAo = aAo;
  vCallout = aCallout;
  vMat = aMat;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

/**
 * A close port of view3d.js's fragment shader, trimmed to what a map at rest
 * needs: no shadow map, no room/cellar pictures (Ascent ships none), no wall
 * sections, no sight lines, no mood grade (Ascent has no "mood").
 *
 * Everything is expressed in this scene's world units; the distances that are
 * metres in theirs are multiplied by uMetre (= the fit's scale).
 */
const MAP_FS = /* glsl */ `
uniform highp sampler2DArray uT0;
uniform highp sampler2DArray uT1;
uniform highp sampler2DArray uT2;
uniform highp sampler2DArray uT3;
uniform vec4 uTexSz;      // texel size of each of the four classes
uniform float uK[16];     // their look constants, see K above
uniform float uCut;       // world Y of the cut-away; >= 1e8 = off
uniform float uMetre;     // world units per metre (the fit's scale)
uniform float uSheetY;    // cut-face colour strength, see sheetStrength()
uniform float uPx;        // world units per pixel at distance 1

varying vec3 vWorld;
varying vec3 vNorm;
varying vec2 vUv;
varying vec3 vCol;
varying float vAo;
varying vec3 vCallout;
varying float vMat;

#include <fog_pars_fragment>

// their sun, normalize([0.42, 0.30, 0.86]) in their z-up frame, written into
// this scene's y-up frame.
const vec3 SUN = vec3(0.418746, 0.857431, -0.299104);

void main() {
  float cutf = floor(mod(vMat, 128.0) / 64.0);
  float sheet = mod(vMat, 2.0);

  // --- albedo: one whole slice of one of the four texture arrays --------
  // The derivatives are taken before the class branch, so the mip level is
  // worked out in uniform control flow (they use textureGrad for the same
  // reason). The layer is the vertex's tile index, an integer, so the lookup
  // never blends two tiles together. The third byte of the layer table is
  // the grain: a surface drawn coarsely (a cliff whose one texture spans
  // 50 m) lays its own grain over itself, repeated 2^k times as often.
  vec2 gX = dFdx(vUv), gY = dFdy(vUv);
  vec3 tp = vec3(vUv, vCallout.y);
  vec4 tx = vec4(1.0);
  vec3 av = vec3(1.0);  // the tile's average colour: their avg() = top mip
  float sz = uTexSz.x;
  if (vCallout.x < 0.5) { tx = textureGrad(uT0, tp, gX, gY); av = textureLod(uT0, tp, 16.0).rgb; }
  else if (vCallout.x < 1.5) { tx = textureGrad(uT1, tp, gX, gY); av = textureLod(uT1, tp, 16.0).rgb; sz = uTexSz.y; }
  else if (vCallout.x < 2.5) { tx = textureGrad(uT2, tp, gX, gY); av = textureLod(uT2, tp, 16.0).rgb; sz = uTexSz.z; }
  else if (vCallout.x < 3.5) { tx = textureGrad(uT3, tp, gX, gY); av = textureLod(uT3, tp, 16.0).rgb; sz = uTexSz.w; }

  if (vCallout.z > 0.5 && cutf < 0.5) {
    float gk = exp2(floor(vCallout.z));
    vec3 gp = vec3(vUv * gk, vCallout.y);
    vec2 gxk = gX * gk, gyk = gY * gk;
    vec3 gr;
    if (vCallout.x < 0.5) gr = textureGrad(uT0, gp, gxk, gyk).rgb;
    else if (vCallout.x < 1.5) gr = textureGrad(uT1, gp, gxk, gyk).rgb;
    else if (vCallout.x < 2.5) gr = textureGrad(uT2, gp, gxk, gyk).rgb;
    else gr = textureGrad(uT3, gp, gxk, gyk).rgb;
    tx.rgb *= mix(1.0, clamp(dot(gr, vec3(0.3, 0.55, 0.15))
                   / max(dot(av, vec3(0.3, 0.55, 0.15)), 0.03), 0.45, 1.7), uK[15]);
  }

  // Cut-out cards (leaves, wire, railings): the mask's alpha is their shape.
  // Far off a mip is a blur in which thin things fade to nothing, so they are
  // given back their share of the alpha, as view3d.js does. Nothing else is
  // alpha-tested - a stain or a decal is the surface under it.
  if (cutf > 0.5) {
    vec2 du = gX * sz, dv = gY * sz;
    float a = tx.a * (1.0 + 0.3 * max(0.0, 0.5 * log2(max(dot(du, du), dot(dv, dv)))));
    if (a < 0.5) discard;
  }

  // --- cut away above the level ----------------------------------------
  if (vWorld.y > uCut) discard;

  vec3 V = normalize(cameraPosition - vWorld);
  float vl = length(vNorm);
  vec3 n;
  if (vl > 0.94) n = (vNorm / vl) * (gl_FrontFacing ? 1.0 : -1.0);
  else {
    n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    if (dot(n, V) < 0.0) n = -n;
  }

  // --- their light: sky dome, sun, baked sky occlusion ------------------
  // Ascent has no lamp pass (model.json lit = {sun:1, sky:1, lights:0}), so
  // view3d.js skips its "game lighting" branch and lights it exactly like
  // this. There is no shadow map here, so the sun's shadow term is 1.
  float ao = cutf > 0.5 ? mix(1.0, vAo, 0.4) : vAo;
  float nl = dot(n, SUN);
  // leaves and needle cards are lit from behind as well (view3d.js's cutf
  // wrap: no hard terminator on foliage)
  float sun = cutf > 0.5
    ? clamp((nl + uK[9]) / (1.0 + uK[9]), 0.0, 1.0) * 0.8 + 0.2 * uK[9]
    : max(nl, 0.0);
  vec3 sky = mix(vec3(0.30, 0.27, 0.245),
                 mix(vec3(0.52, 0.56, 0.62), vec3(0.42, 0.53, 0.76), uK[11]),
                 n.y * 0.5 + 0.5);
  vec3 sunC = mix(vec3(1.24), vec3(1.44, 1.25, 1.02), uK[11]) * uK[4];
  vec3 base = pow(tx.rgb * vCol, vec3(2.2));
  float a2 = ao * ao;
  float fr = pow(1.0 - max(dot(n, V), 0.0), 4.0) * uK[7] * (1.0 - cutf);
  vec3 c = base * (sky * (0.16 + 0.84 * a2) * uK[3] + sunC * sun * (0.55 + 0.45 * ao))
         + sky * fr * a2 * uK[3];

  // --- what the cut-away leaves behind: a drawn section -----------------
  if (uCut < 1.0e8) {
    float below = uCut - vWorld.y;
    c *= 1.0 - 0.30 * smoothstep(0.3 * uMetre, 3.2 * uMetre, below);
    // what lies below this level's floor steps back - greyer and darker.
    // Their uHead is 0 without the rooms_ pictures, so the step starts at
    // hd = 2.2 m below the cut rather than at the head height.
    float under = smoothstep(2.9 * uMetre, 4.1 * uMetre, below);
    c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))) * 0.42, under * 0.78);
    // Seen from behind, the cut fills flat in the material's own colour -
    // a brick wall cut brick-red, a concrete one grey. Theirs is the tile's
    // average colour (avg()), so the face reads as one solid material.
    if (!gl_FrontFacing && cutf < 0.5 && sheet < 0.5) {
      vec3 own = pow(av * vCol, vec3(2.2)) * 0.52 + 0.004;
      c = mix(vec3(0.052, 0.056, 0.068), own, uK[13] * uSheetY);
    }
    // ...and a light line along the top of everything it slices, a pixel and
    // a half wide at any zoom.
    float wd = max(0.03, 1.6 * length(cameraPosition - vWorld) * uPx);
    float edge = (1.0 - smoothstep(0.55 * wd, wd, below))
               * (1.0 - smoothstep(0.55, 0.9, abs(n.y))) * uK[12];
    c = mix(c, c + vec3(0.30, 0.31, 0.33)
                   * (0.35 + 0.65 * dot(c, vec3(0.3, 0.55, 0.15))) + 0.035, edge);
  }

  // --- from light to picture: exposure, then a curve between a soft
  // roll-off and a film's (their generic one: Ascent has no mood grade) ----
  c *= uK[0];
  vec3 soft = c * (1.0 + c * 0.25) / (1.0 + c) * 1.35;
  vec3 film = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14) * 1.08;
  c = pow(clamp(mix(soft, film, uK[1]), 0.0, 1.0), vec3(1.0 / 2.2));
  c = mix(c, c * c * (3.0 - 2.0 * c), uK[10]);               // a little contrast
  c = mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, uK[2]);    // colour strength

  gl_FragColor = vec4(c, 1.0);
  #include <fog_fragment>
}
`;

type MapUniforms = {
  uT0: { value: THREE.Texture };
  uT1: { value: THREE.Texture };
  uT2: { value: THREE.Texture };
  uT3: { value: THREE.Texture };
  uTexSz: { value: THREE.Vector4 };
  uK: { value: Float32Array };
  uCut: { value: number };
  uMetre: { value: number };
  uSheetY: { value: number };
  uPx: { value: number };
  // three refreshes these itself for any material with fog: true
  fogColor: { value: THREE.Color };
  fogDensity: { value: number };
  fogNear: { value: number };
  fogFar: { value: number };
};

/**
 * The map's own material: no scene lights, no three.js tone mapping - the
 * lighting and the picture curve above are callouts.io's own, so the map
 * looks the way their viewer shows it. Fog is three's, so the map recedes
 * with everything else in the scene.
 */
function buildMaterial(u: MapUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: u,
    vertexShader: MAP_VS,
    fragmentShader: MAP_FS,
    side: THREE.DoubleSide,
    fog: true,
  });
}

/**
 * Radar pixel -> model-frame metres (x/y horizontal, z up).
 * map.json's `world` is [x at px 0, y at py 0, ...]; the radar image runs
 * y-down while the model runs y-up.
 */
export function radarToModel(
  meta: CalloutsMeta,
  px: number,
  py: number
): { x: number; y: number } {
  const m = meta.mPerPx;
  return { x: meta.world[0] + px * m, y: meta.world[1] - py * m };
}

export async function loadCalloutsMap(
  mapId: string
): Promise<CalloutsMapHandle> {
  const base = `${BASE}/${mapId}`;
  const [model, mapJson, bin] = await Promise.all([
    fetchJson<ModelJson>(`${base}/model.json`),
    fetchJson<RawMapJson>(`${base}/map.json`),
    fetchBinary(`${base}/model.bin.gz`),
  ]);

  const decoded = decodeModel(bin, model.nv, model.ni, [
    model.grid,
    model.grid,
    model.gridz,
  ]);

  // callouts frame (x, y horizontal, z up) -> three.js Y-up: (x, z, -y).
  // A proper rotation, so winding and normals stay valid.
  const n = decoded.nv;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = decoded.position[i * 3];
    pos[i * 3 + 1] = decoded.position[i * 3 + 2];
    pos[i * 3 + 2] = -decoded.position[i * 3 + 1];
    nor[i * 3] = decoded.normal[i * 3];
    nor[i * 3 + 1] = decoded.normal[i * 3 + 2];
    nor[i * 3 + 2] = -decoded.normal[i * 3 + 1];
  }

  // (texture class, tile, grain) per vertex, straight from the layer table's
  // three bytes - view3d.js reads the same three bytes into its own table
  // (class, tile index, grain). The tile is one byte: a class holds at most
  // 256 tiles in this format.
  const lay = model.tex.lay;
  const callout = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const o = decoded.layer[i] * 3;
    if (o + 2 < lay.length) {
      callout[i * 3] = lay[o];
      callout[i * 3 + 1] = lay[o + 1];
      callout[i * 3 + 2] = lay[o + 2];
    } else {
      callout[i * 3] = 255; // no texture: flat colour
    }
  }

  // Material flags (cut-out card / natural level / sheet). A model that ships
  // no sheets never marks a layer as one.
  const mat = decoded.mat;
  if (!model.sheets) for (let i = 0; i < n; i++) mat[i] &= ~1;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(decoded.uv, 2));
  geometry.setAttribute(
    "aColor",
    new THREE.BufferAttribute(decoded.color, 3, true)
  );
  geometry.setAttribute("aAo", new THREE.BufferAttribute(decoded.ao, 1, true));
  geometry.setAttribute("aCallout", new THREE.BufferAttribute(callout, 3));
  geometry.setAttribute("aMat", new THREE.BufferAttribute(mat, 1));
  geometry.setIndex(new THREE.BufferAttribute(decoded.index, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const fallback = whiteArray();
  const sizes = model.tex.sizes;
  const uniforms: MapUniforms = {
    uT0: { value: fallback },
    uT1: { value: fallback },
    uT2: { value: fallback },
    uT3: { value: fallback },
    uTexSz: {
      value: new THREE.Vector4(
        sizes[0] ?? 512,
        sizes[1] ?? 256,
        sizes[2] ?? 128,
        sizes[3] ?? 64
      ),
    },
    uK: { value: K },
    uCut: { value: 1e9 },
    uMetre: { value: 1 },
    uSheetY: {
      value: model.sheets
        ? sheetStrength(mapJson.wallcol, mapJson.floorcol)
        : 1,
    },
    uPx: { value: 0.001 },
    fogColor: { value: new THREE.Color() },
    fogDensity: { value: 0.00006 },
    fogNear: { value: 1 },
    fogFar: { value: 1000 },
  };
  const material = buildMaterial(uniforms);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `callouts_${mapId}`;

  const root = new THREE.Group();
  root.name = `map_${mapId}`;
  root.add(mesh);

  let disposed = false;
  // Textures stream in behind the already-visible geometry.
  buildTextureArrays(base, model.tex, new Set(model.cut ?? []))
    .then((arrays) => {
      if (disposed) {
        arrays.forEach((t) => t?.dispose());
        return;
      }
      uniforms.uT0.value = arrays[0] ?? fallback;
      uniforms.uT1.value = arrays[1] ?? fallback;
      uniforms.uT2.value = arrays[2] ?? fallback;
      uniforms.uT3.value = arrays[3] ?? fallback;
      console.info(
        `[callouts] ${mapId}: ${n} verts, ` +
          `${arrays.filter(Boolean).length} texture arrays in`
      );
    })
    .catch((err) => console.warn("[callouts] textures failed", err));

  console.info(
    `[callouts] ${mapId}: decoded ${n} verts / ${decoded.index.length / 3} tris ` +
      `from ${(bin.byteLength / 1e6).toFixed(1)} MB packed`
  );

  const meta: CalloutsMeta = {
    mapId,
    size: mapJson.size,
    mPerPx: mapJson.m_per_px ?? 0.06561,
    world: mapJson.world ?? [0, 0],
    porg: model.porg ?? [0, 0, 0],
    levels: mapJson.levels ?? [],
    points: mapJson.points ?? [],
    labels: mapJson.labels ?? [],
    walk: mapJson.walk ?? null,
  };

  // GRID cm -> model metres -> loader source frame (which omits porg, since
  // fitLevel re-centres the geometry anyway).
  const affine = GRID_AFFINE[mapId.toLowerCase()];
  const org = meta.porg;
  const gridToSource = affine
    ? (gx: number, gy: number) => ({
        x: gx * affine[0] + affine[2] - org[0],
        z: org[1] - (gy * affine[1] + affine[3]),
      })
    : undefined;

  return {
    root,
    meta,
    gridToSource,
    setCutWorld: (worldY, metre) => {
      uniforms.uCut.value = worldY == null ? 1e9 : worldY;
      if (metre) uniforms.uMetre.value = metre;
    },
    setPixelScale: (px) => {
      uniforms.uPx.value = px;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      geometry.dispose();
      material.dispose();
      [uniforms.uT0, uniforms.uT1, uniforms.uT2, uniforms.uT3].forEach((slot) => {
        const t = slot.value;
        if (t !== fallback && (t as THREE.DataArrayTexture).isDataArrayTexture) {
          t.dispose();
        }
      });
      fallback.dispose();
    },
  };
}
