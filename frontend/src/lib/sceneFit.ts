import * as THREE from "three";

/**
 * Fits the (huge) map GLB into a canonical +-WORLD_SIZE world and projects
 * GRID telemetry coordinates onto it.
 *
 * The map GLBs are exported from Unreal at their native scale (~10-20k units
 * across) while GRID telemetry is in game centimetres (~12k across) and is
 * rotated relative to the GLB. Both frames are normalised independently:
 *
 *   - the level's *ground* footprint (horizontal triangles only, sky/art/
 *     scatter meshes excluded) is scaled and centred so it fills +-WORLD_SIZE,
 *   - the GRID bounds reported by GET /api/v1/maps are mapped onto that same
 *     footprint with the calibrated axis swap/negation below.
 *
 * Using the ground footprint - rather than the whole mesh bbox - matters:
 * backdrop geometry pushes the raw bbox out to z=-17861 while the playable
 * floor only spans z=[-3456, 3620], and fitting to the raw bbox would leave
 * the map tiny and off-centre.
 *
 * A height field built from the level's horizontal triangles gives each
 * projected point the real ground height, so markers sit on the terrain
 * instead of floating.
 */

const SKIP_NAME = /Vista|SkyDome|Lighting|Cloud|Water|Sky/i;
/** Meshes bigger than this (world units) are scatter/skydomes, not the level. */
const MAX_SPAN = 9000;
const HF_RES = 128;
/** A triangle is "ground" when its normal is within this of straight up. */
const MIN_UP = 0.85;

/** Canonical world half-size used by the camera / grid helper. */
export const WORLD_SIZE = 2000;

/**
 * GRID (x, y) -> map top-down axes.
 *
 * Calibrated offline against the Ascent GLB: GRID roam points were mapped
 * through each of the 8 flip/rotation candidates and scored on how many land
 * on real ground geometry (precision), how well the two footprints overlap
 * (IoU), and whether both bombsite plant clusters land on walkable floor.
 * flip=-1 / rot=90 won all three, and maps GRID y -> -mapX and GRID x -> -mapZ.
 *
 * If another map ever disagrees, this one line is the knob to turn.
 */
function gridToMapAxes(gx: number, gy: number): [number, number] {
  return [-gy, -gx];
}

export interface GridEnvelope {
  min: [number, number];
  max: [number, number];
}

export interface MapFit {
  /** uniform scale applied to the GLB */
  scale: number;
  /** half extents of the fitted ground footprint on X / Z */
  halfX: number;
  halfZ: number;
  /** fitted ground footprint in world space, ground level at y = 0 */
  box: THREE.Box3;
  /** ground height field, in world space */
  heightField: HeightField | null;
  /**
   * Source-frame height the fit subtracted: worldY = (srcY - groundY) * scale.
   * Needed to express a cut-away height (given in the map's own frame) in
   * world units.
   */
  groundY: number;
  /**
   * Source-frame point the fit maps onto the world origin:
   *   world = (src - origin) * scale
   * (origin.y is `groundY`). Needed to put anything given in the map's own
   * frame - a cut height, a callout label's spot - into world space without
   * going back through the fit.
   */
  origin: THREE.Vector3;
  /**
   * Direct GRID -> world projection, present when the map ships its own
   * calibrated frame (the callouts format). Takes precedence over the
   * envelope mapping in gridToWorld(): the telemetry bbox is only an
   * approximation of the playable bounds, while the calibrated affine
   * lands points on the actual floor (97.5% vs 47% for Ascent).
   */
  project?: (gx: number, gy: number) => { x: number; y: number; z: number };
}

interface HeightField {
  res: number;
  minX: number;
  minZ: number;
  cell: number;
  /** ground Y per cell, NaN where unknown */
  data: Float32Array;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
/** Scratch vector for the ground-scan callback (never the triangle verts). */
const _p = new THREE.Vector3();

function hasAncestorMatch(obj: THREE.Object3D, re: RegExp): boolean {
  let p: THREE.Object3D | null = obj;
  while (p) {
    if (re.test(p.name)) return true;
    p = p.parent;
  }
  return false;
}

/**
 * Collect the level's meshes (sky / art / oversized scatter excluded) and,
 * in the same pass, every horizontal "ground" triangle.
 *
 * `visit` receives the three world-space vertices of each ground triangle.
 * Doing the collection and the ground scan together keeps us to a single walk
 * over ~1.8M triangles.
 */
function collectLevel(
  root: THREE.Object3D,
  visit?: (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => void
): THREE.Mesh[] {
  root.updateWorldMatrix(true, true);
  const meshes: THREE.Mesh[] = [];
  const tmp = new THREE.Box3();
  const size = new THREE.Vector3();

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
    if (hasAncestorMatch(obj, SKIP_NAME)) return;
    const geo = mesh.geometry;
    if (!geo) return;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox) return;
    tmp.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
    tmp.getSize(size);
    if (size.x > MAX_SPAN || size.z > MAX_SPAN) return;
    meshes.push(mesh);

    if (!visit) return;

    const pAttr = geo.attributes.position;
    if (!pAttr) return;
    const index = geo.index;
    const triCount = index ? index.count / 3 : Math.floor(pAttr.count / 3);
    const mat = mesh.matrixWorld;

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      _a.fromBufferAttribute(pAttr, i0).applyMatrix4(mat);
      _b.fromBufferAttribute(pAttr, i1).applyMatrix4(mat);
      _c.fromBufferAttribute(pAttr, i2).applyMatrix4(mat);

      // Face normal from the *world-space* vertices: the stored normals are
      // local, so a rotated node would otherwise flip the ground test.
      ab.subVectors(_b, _a);
      ac.subVectors(_c, _a);
      cross.crossVectors(ab, ac);
      const len = cross.length();
      if (len === 0 || Math.abs(cross.y / len) < MIN_UP) continue;

      visit(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, _c.x, _c.y, _c.z);
    }
  });

  return meshes;
}

/** Minimum ground height per cell, from the level's horizontal triangles. */
function buildHeightField(
  meshes: THREE.Mesh[],
  box: THREE.Box3
): HeightField | null {
  if (box.isEmpty()) return null;
  const minX = box.min.x;
  const minZ = box.min.z;
  const w = box.max.x - minX;
  const d = box.max.z - minZ;
  if (!(w > 0) || !(d > 0)) return null;
  const cell = Math.max(w, d) / HF_RES;
  const data = new Float32Array(HF_RES * HF_RES).fill(Number.NaN);

  const mat = new THREE.Matrix4();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const pAttr = geo?.attributes?.position;
    if (!pAttr) continue;
    const index = geo.index;
    const triCount = index ? index.count / 3 : Math.floor(pAttr.count / 3);
    mat.copy(mesh.matrixWorld);

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pAttr, i0).applyMatrix4(mat);
      b.fromBufferAttribute(pAttr, i1).applyMatrix4(mat);
      c.fromBufferAttribute(pAttr, i2).applyMatrix4(mat);

      // World-space face normal (stored normals are local-space).
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      cross.crossVectors(ab, ac);
      const clen = cross.length();
      // Up-facing only. Taking abs() here would admit ceilings and the
      // underside of the terrain slab (p1 of the field was -2149), and since
      // each cell keeps its *lowest* surface those would swallow the real
      // walkable floor and drop markers through it.
      if (clen === 0 || cross.y / clen < MIN_UP) continue;

      const ax = Math.min(a.x, b.x, c.x);
      const bx = Math.max(a.x, b.x, c.x);
      const az = Math.min(a.z, b.z, c.z);
      const bz = Math.max(a.z, b.z, c.z);
      const gx0 = Math.max(0, Math.floor((ax - minX) / cell));
      const gx1 = Math.min(HF_RES - 1, Math.floor((bx - minX) / cell));
      const gz0 = Math.max(0, Math.floor((az - minZ) / cell));
      const gz1 = Math.min(HF_RES - 1, Math.floor((bz - minZ) / cell));
      if (gx1 < gx0 || gz1 < gz0) continue;
      // Deliberately no cell-count cap: the big floor quads are exactly what
      // must reach the field, and the bounds above already clamp the loops.

      const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      if (Math.abs(det) < 1e-9) continue;

      for (let gx = gx0; gx <= gx1; gx++) {
        const px = minX + (gx + 0.5) * cell;
        for (let gz = gz0; gz <= gz1; gz++) {
          const pz = minZ + (gz + 0.5) * cell;
          const l0 = ((b.z - c.z) * (px - c.x) + (c.x - b.x) * (pz - c.z)) / det;
          const l1 = ((c.z - a.z) * (px - c.x) + (a.x - c.x) * (pz - c.z)) / det;
          const l2 = 1 - l0 - l1;
          if (l0 < -0.001 || l1 < -0.001 || l2 < -0.001) continue;
          const y = l0 * a.y + l1 * b.y + l2 * c.y;
          const k = gz * HF_RES + gx;
          // keep the lowest surface per cell (walkable ground)
          if (Number.isNaN(data[k]) || y < data[k]) data[k] = y;
        }
      }
    }
  }
  return { res: HF_RES, minX, minZ, cell, data };
}

/** Ground height at a world-space (x, z), or null where the field is empty. */
export function sampleHeight(
  hf: HeightField | null,
  x: number,
  z: number
): number | null {
  if (!hf) return null;
  const gx = Math.floor((x - hf.minX) / hf.cell);
  const gz = Math.floor((z - hf.minZ) / hf.cell);
  if (gx < 0 || gz < 0 || gx >= hf.res || gz >= hf.res) return null;
  const y = hf.data[gz * hf.res + gx];
  return Number.isNaN(y) ? null : y;
}

/**
 * Normalise a freshly-loaded map GLB into +-WORLD_SIZE and build the ground
 * height field used to keep markers on the terrain.
 *
 * Must be called while `root` is already in the scene graph: it reads world
 * matrices, rewrites `root.scale` / `root.position`, then re-reads them.
 *
 * `gridToSource`, when given, maps GRID telemetry into the map's *source*
 * frame (the coordinates the loader produced, before the fit transform) and
 * is used to build MapFit.project - a calibrated replacement for the
 * envelope mapping.
 */
export function fitLevel(
  root: THREE.Object3D,
  gridToSource?: (gx: number, gy: number) => { x: number; z: number }
): MapFit {
  // --- pass 1: ground footprint + typical ground height (original coords) --
  const ground = new THREE.Box3();
  const groundYs: number[] = [];
  const collect = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    ground.expandByPoint(_p.set(ax, ay, az));
    ground.expandByPoint(_p.set(bx, by, bz));
    ground.expandByPoint(_p.set(cx, cy, cz));
    groundYs.push(ay, by, cy);
  };
  const meshes = collectLevel(root, collect);

  // collectLevel rejects sky/backdrop/oversized meshes for fitting purposes,
  // but they are still in the scene graph - and one of them engulfs the
  // camera (the whole frame renders as flat grey). Hide every rejected mesh.
  const kept = new Set(meshes);
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if ((mesh as unknown as { isMesh?: boolean }).isMesh) {
      mesh.visible = kept.has(mesh);
    }
  });

  let scale = 1;
  let cx = 0;
  let cz = 0;
  let medianY = 0;
  if (!ground.isEmpty() && groundYs.length > 0) {
    const size = ground.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z) || 1;
    scale = (WORLD_SIZE * 2) / span;
    const centre = ground.getCenter(new THREE.Vector3());
    cx = centre.x;
    cz = centre.z;
    groundYs.sort((p, q) => p - q);
    medianY = groundYs[Math.floor(groundYs.length / 2)];
  }

  // world = (old - [cx, medianY, cz]) * scale  -> footprint centred on the
  // origin and the typical walking surface sitting exactly on y = 0.
  root.scale.multiplyScalar(scale);
  root.position.set(-cx * scale, -medianY * scale, -cz * scale);
  root.updateWorldMatrix(true, true);

  const box = ground.clone();
  box.min.sub(new THREE.Vector3(cx, medianY, cz)).multiplyScalar(scale);
  box.max.sub(new THREE.Vector3(cx, medianY, cz)).multiplyScalar(scale);

  const heightField = buildHeightField(meshes, box);

  if (heightField) {
    // Clamp against garbage rather than against the fit's own statistics.
    // A band derived from `groundYs` is collected before the transform and
    // still admits the terrain slab's underside, so it clipped the real
    // walking surface (p50 = 111 world) down to hi = 77 and buried every
    // marker. The field is already up-facing-only, so derive a robust band
    // from its own distribution instead - same units, no skew.
    const d = heightField.data;
    const raw: number[] = [];
    for (let i = 0; i < d.length; i++) {
      if (!Number.isNaN(d[i])) raw.push(d[i]);
    }
    if (raw.length > 0) {
      raw.sort((a, b) => a - b);
      const at = (p: number) => raw[Math.min(raw.length - 1, Math.floor(raw.length * p))];
      const p05 = at(0.05);
      const p95 = at(0.95);
      const span = Math.max(p95 - p05, 1);
      const lo = p05 - span * 1.5;
      const hi = p95 + span * 1.5;
      for (let i = 0; i < d.length; i++) {
        const v = d[i];
        if (Number.isNaN(v)) continue;
        if (v < lo) d[i] = lo;
        else if (v > hi) d[i] = hi;
      }
    }
  }

  const halfX = (box.max.x - box.min.x) / 2;
  const halfZ = (box.max.z - box.min.z) / 2;

  const _bb = new THREE.Box3();
  const _sz = new THREE.Vector3();

  // Material repair. This exporter writes a broken PBR block for every
  // material in the GLB: the albedo texture is duplicated into `emissiveMap`
  // with a white `emissive`, and `metalness`/`roughness` are both pinned to 1.
  // Three.js then renders the surface as a flat unlit copy of its own texture
  // (Ascent's roof tiles glow pure white; metalness 1 with no environment map
  // kills all diffuse shading), so the whole level looks like a decal.
  //
  // An emissive map that is literally the albedo map carries no information -
  // drop it and zero the glow. The pinned metalness/roughness pair is likewise
  // an export default rather than authoring intent: a dielectric (metalness 0)
  // with a mid roughness is what these surfaces are supposed to be.
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (!std || std.type !== "MeshStandardMaterial") continue;
      if (std.emissiveMap && std.emissiveMap === std.map) {
        std.emissiveMap = null;
        std.emissive.setHex(0);
        std.emissiveIntensity = 1;
        std.needsUpdate = true;
      }
      if (std.metalness === 1 && std.roughness === 1) {
        std.metalness = 0;
        std.roughness = 0.85;
      }
    }
  });

  // Second cull: untextured, near-black meshes are preview/collision shells
  // from the Unreal export (Ascent ships a 1582-unit black dome over mid).
  // Real level art is textured, so require both a black albedo and no map,
  // plus a footprint large enough that we never eat legit small props.
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!(mesh as unknown as { isMesh?: boolean }).isMesh || !mesh.visible) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const blackUntextured = mats.every((m) => {
      const std = m as THREE.MeshStandardMaterial;
      const c = std.color;
      const lum = c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : 1;
      return !std.map && lum < 0.05;
    });
    if (!blackUntextured) return;
    const g = mesh.geometry;
    if (!g) return;
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingBox) return;
    _bb.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld);
    _bb.getSize(_sz);
    if (Math.max(_sz.x, _sz.z) > 400) mesh.visible = false;
  });

  const project = gridToSource
    ? (gx: number, gy: number) => {
        const s = gridToSource(gx, gy);
        const x = (s.x - cx) * scale;
        const z = (s.z - cz) * scale;
        return { x, y: sampleHeight(heightField, x, z) ?? 0, z };
      }
    : undefined;

  return {
    scale,
    halfX,
    halfZ,
    box,
    heightField,
    groundY: medianY,
    origin: new THREE.Vector3(cx, medianY, cz),
    project,
  };
}

/**
 * Project GRID telemetry into the fitted world.
 *
 * Both frames are normalised independently: the GRID envelope is mapped onto
 * the ground footprint, so the fit stays valid regardless of how big the GLB
 * or the telemetry happens to be.
 */
export function gridToWorld(
  gx: number,
  gy: number,
  envelope: GridEnvelope | null,
  fit: MapFit
): { x: number; y: number; z: number } {
  // A calibrated frame (callouts maps) beats the envelope approximation.
  if (fit.project) return fit.project(gx, gy);
  if (!envelope) {
    return {
      x: (fit.box.min.x + fit.box.max.x) / 2,
      y: 0,
      z: (fit.box.min.z + fit.box.max.z) / 2,
    };
  }

  const [tx, tz] = gridToMapAxes(gx, gy);

  // GRID envelope expressed in the same (already transformed) axes.
  const [minX, minY] = envelope.min;
  const [maxX, maxY] = envelope.max;
  const corners: [number, number][] = [
    gridToMapAxes(minX, minY),
    gridToMapAxes(minX, maxY),
    gridToMapAxes(maxX, minY),
    gridToMapAxes(maxX, maxY),
  ];
  let txMin = Infinity;
  let txMax = -Infinity;
  let tzMin = Infinity;
  let tzMax = -Infinity;
  for (const [px, pz] of corners) {
    if (px < txMin) txMin = px;
    if (px > txMax) txMax = px;
    if (pz < tzMin) tzMin = pz;
    if (pz > tzMax) tzMax = pz;
  }

  const u = txMax > txMin ? (tx - txMin) / (txMax - txMin) : 0.5;
  const v = tzMax > tzMin ? (tz - tzMin) / (tzMax - tzMin) : 0.5;

  const x = fit.box.min.x + u * (fit.halfX * 2);
  const z = fit.box.min.z + v * (fit.halfZ * 2);
  const y = sampleHeight(fit.heightField, x, z) ?? 0;
  return { x, y, z };
}
