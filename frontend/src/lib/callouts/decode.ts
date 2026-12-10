/**
 * Port of callouts.io's `v3piece()` (v3work.js) - unpacks one packed map
 * model buffer (format v8) into plain vertex arrays with normals computed
 * from the triangles, exactly as their worker does.
 *
 * Packed layout, all little-endian:
 *   [nv * 8 bytes]  u16 x4 per vertex: delta-encoded position (chain:
 *                   p = (p + d) & 65535) + a raw "layer word" (texture layer
 *                   in its low 11 bits)
 *   [nv * 4 bytes]  i16 x2 per vertex: texture coordinate, uv = ti / 256
 *   [nv * 4 bytes]  u8 x4 per vertex: albedo r,g,b + sky-occlusion (ao)
 *   [nv * 4 bytes]  u8 x4 per vertex: baked light r,g,b + flags
 *                   (bit 6 = cut-out card, bits 4-5 = "natural" level)
 *   [pad to 4]      u32 indices, delta coded: v===0 ? ++hw : hw + 1 - v
 *
 * The model ships no normals. They are worked out from the triangles: at
 * each corner, the normals of the triangles meeting there (same place, same
 * layer) and facing within 58 degrees of each other, weighted by area, so a
 * curved surface shades smoothly while a wall edge stays an edge. A vertex
 * whose corners want disagreeing normals is duplicated once per normal.
 */

export interface DecodedModel {
  /** vertex count after hard-edge duplication */
  nv: number;
  /** positions in metres, callouts frame (x/y horizontal, z up) */
  position: Float32Array;
  /** unit normals, same frame */
  normal: Float32Array;
  /** texture coordinates (callouts units: int16 / 256) */
  uv: Float32Array;
  /** per-vertex albedo rgb, 0..255 */
  color: Uint8Array;
  /** per-vertex sky occlusion, 0..255 (1 = open sky) */
  ao: Uint8Array;
  /** texture layer id per vertex (0..2047) */
  layer: Uint16Array;
  /**
   * per-vertex material flags, straight from the model's two flag bytes:
   * bit 0 = the layer word's top bit (a "sheet": a one-sided wall panel),
   * bits 4-5 = natural level (terrain / rock / cover), bit 6 = cut-out card.
   * The shader reads them the same way view3d.js's vertex shader does.
   */
  mat: Uint8Array;
  /** triangle list */
  index: Uint32Array;
}

/**
 * @param buf  gunzipped model.bin.gz bytes
 * @param nv   vertex count from model.json
 * @param ni   index count from model.json
 * @param g    metres per position step [x, y, z] = [grid, grid, gridz]
 */
export function decodeModel(
  buf: ArrayBuffer,
  nv: number,
  ni: number,
  g: readonly [number, number, number]
): DecodedModel {
  const d = new Uint16Array(buf, 0, nv * 4);
  const t = new Int16Array(buf, nv * 8, nv * 2);
  const b = new Uint8Array(buf, nv * 12, nv * 8);
  const e = new Uint32Array(buf, nv * 20 + ((4 - (nv * 20) % 4) % 4), ni);

  // Working arrays grow when hard edges force vertex copies.
  let cap = nv + (nv >> 2) + 1024;
  let P = new Uint16Array(cap * 4);
  let UV = new Int16Array(cap * 2);
  let C = new Uint8Array(cap * 4);
  let F = new Uint8Array(cap);
  let N = new Int8Array(cap * 4);
  let nxt = new Int32Array(cap).fill(-1);
  const I = new Uint32Array(ni);

  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0, o = 0; i < nv; i++, o += 4) {
    x = (x + d[i]) & 65535;
    y = (y + d[nv + i]) & 65535;
    z = (z + d[2 * nv + i]) & 65535;
    P[o] = x;
    P[o + 1] = y;
    P[o + 2] = z;
    P[o + 3] = d[3 * nv + i];
    UV[i * 2] = t[i];
    UV[i * 2 + 1] = t[nv + i];
    C[o] = b[i];
    C[o + 1] = b[nv + i];
    C[o + 2] = b[2 * nv + i];
    C[o + 3] = b[3 * nv + i];
    F[i] = b[7 * nv + i];
  }
  for (let k = 0, hw = -1; k < ni; k++) {
    const v = e[k];
    I[k] = v === 0 ? ++hw : hw + 1 - v;
  }

  // Vertices at the same place of the same layer count as one for normals
  // (a texture seam does not make an edge).
  let hb = 1024;
  while (hb < nv * 2) hb <<= 1;
  const mask = hb - 1;
  const tab = new Int32Array(hb).fill(-1);
  const rep = new Uint32Array(nv);
  for (let i = 0; i < nv; i++) {
    const o = i * 4;
    const la = P[o + 3];
    const fa = F[i];
    let h =
      Math.imul(P[o] | (P[o + 1] << 16), 0x9e3779b1) ^
      Math.imul(P[o + 2] | (P[o + 3] << 16), 0x85ebca6b) ^
      Math.imul(la + 1, 0xc2b2ae35);
    h = (h ^ (h >>> 15)) & mask;
    for (;;) {
      const j = tab[h];
      if (j < 0) {
        tab[h] = i;
        rep[i] = i;
        break;
      }
      const q = j * 4;
      if (
        P[q] === P[o] &&
        P[q + 1] === P[o + 1] &&
        P[q + 2] === P[o + 2] &&
        P[q + 3] === P[o + 3] &&
        F[j] === fa
      ) {
        rep[i] = j;
        break;
      }
      h = (h + 1) & mask;
    }
  }

  // Each triangle's own normal (unit) and area, from grid-step deltas scaled
  // to metres.
  const nt = (ni / 3) | 0;
  const FN = new Float32Array(nt * 4);
  const gx = g[0];
  const gy = g[1];
  const gz = g[2];
  for (let k = 0; k < nt; k++) {
    const a = I[3 * k] * 4;
    const b_ = I[3 * k + 1] * 4;
    const c = I[3 * k + 2] * 4;
    const ux = (P[b_] - P[a]) * gx;
    const uy = (P[b_ + 1] - P[a + 1]) * gy;
    const uz = (P[b_ + 2] - P[a + 2]) * gz;
    const vx = (P[c] - P[a]) * gx;
    const vy = (P[c + 1] - P[a + 1]) * gy;
    const vz = (P[c + 2] - P[a + 2]) * gz;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l > 1e-12) {
      FN[4 * k] = nx / l;
      FN[4 * k + 1] = ny / l;
      FN[4 * k + 2] = nz / l;
      FN[4 * k + 3] = l;
    }
  }

  // Which corners meet at each welded place.
  const cnt = new Uint32Array(nv + 1);
  for (let k = 0; k < ni; k++) cnt[rep[I[k]] + 1]++;
  for (let i = 0; i < nv; i++) cnt[i + 1] += cnt[i];
  const adj = new Uint32Array(ni);
  const fill = cnt.slice(0, nv);
  for (let k = 0; k < ni; k++) adj[fill[rep[I[k]]]++] = k;

  // Each corner's normal, place by place: shared where the triangles agree,
  // per-normal copies where they disagree (hard edges), never copied for
  // cut-out cards (leaves/wire) nor where dozens of triangles meet.
  const SMOOTH = Math.cos((58 * Math.PI) / 180);
  const ALL = Math.cos((45 * Math.PI) / 180);
  const TOL = 18;
  const has = new Uint8Array(nv);
  let nv2 = nv;

  const put = (k: number, sx: number, sy: number, sz: number) => {
    const l = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
    const qx = Math.round((sx / l) * 127);
    const qy = Math.round((sy / l) * 127);
    const qz = Math.round((sz / l) * 127);
    const v = I[k];
    if (!has[v]) {
      has[v] = 1;
      N[v * 4] = qx;
      N[v * 4 + 1] = qy;
      N[v * 4 + 2] = qz;
      return;
    }
    if ((F[v] >> 6) & 1) return; // cut-out card: one normal is enough
    for (let u = v; ; ) {
      const o = u * 4;
      if (
        Math.abs(N[o] - qx) <= TOL &&
        Math.abs(N[o + 1] - qy) <= TOL &&
        Math.abs(N[o + 2] - qz) <= TOL
      ) {
        I[k] = u;
        return;
      }
      if (nxt[u] >= 0) {
        u = nxt[u];
        continue;
      }
      if (nv2 === cap) {
        cap = cap + (cap >> 1) + 1024;
        const P2 = new Uint16Array(cap * 4);
        const U2 = new Int16Array(cap * 2);
        const C2 = new Uint8Array(cap * 4);
        const F2 = new Uint8Array(cap);
        const N2 = new Int8Array(cap * 4);
        const X2 = new Int32Array(cap).fill(-1);
        P2.set(P);
        U2.set(UV);
        C2.set(C);
        F2.set(F);
        N2.set(N);
        X2.set(nxt);
        P = P2;
        UV = U2;
        C = C2;
        F = F2;
        N = N2;
        nxt = X2;
      }
      const w = nv2++;
      const p = w * 4;
      const s = v * 4;
      nxt[u] = w;
      P[p] = P[s];
      P[p + 1] = P[s + 1];
      P[p + 2] = P[s + 2];
      P[p + 3] = P[s + 3];
      UV[w * 2] = UV[v * 2];
      UV[w * 2 + 1] = UV[v * 2 + 1];
      C[p] = C[s];
      C[p + 1] = C[s + 1];
      C[p + 2] = C[s + 2];
      C[p + 3] = C[s + 3];
      F[w] = F[v];
      N[p] = qx;
      N[p + 1] = qy;
      N[p + 2] = qz;
      I[k] = w;
      return;
    }
  };

  for (let r = 0; r < nv; r++) {
    const a0 = cnt[r];
    const a1 = cnt[r + 1];
    const n = a1 - a0;
    if (!n) continue;
    if (n === 1) {
      const f = ((adj[a0] / 3) | 0) * 4;
      put(adj[a0], FN[f], FN[f + 1], FN[f + 2]);
      continue;
    }
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (let q = a0; q < a1; q++) {
      const f = ((adj[q] / 3) | 0) * 4;
      const w = FN[f + 3];
      sx += FN[f] * w;
      sy += FN[f + 1] * w;
      sz += FN[f + 2] * w;
    }
    const l = Math.sqrt(sx * sx + sy * sy + sz * sz);
    let same = l > 1e-12;
    if (same) {
      const lim = ALL * l;
      for (let q = a0; q < a1; q++) {
        const f = ((adj[q] / 3) | 0) * 4;
        if (FN[f] * sx + FN[f + 1] * sy + FN[f + 2] * sz < lim) {
          same = false;
          break;
        }
      }
    }
    if (same) {
      for (let q = a0; q < a1; q++) put(adj[q], sx, sy, sz);
      continue;
    }
    if (n > 40) {
      for (let q = a0; q < a1; q++) {
        const f = ((adj[q] / 3) | 0) * 4;
        put(adj[q], FN[f], FN[f + 1], FN[f + 2]);
      }
      continue;
    }
    for (let q = a0; q < a1; q++) {
      const f0 = ((adj[q] / 3) | 0) * 4;
      const fx = FN[f0];
      const fy = FN[f0 + 1];
      const fz = FN[f0 + 2];
      sx = 0;
      sy = 0;
      sz = 0;
      for (let j = a0; j < a1; j++) {
        const f = ((adj[j] / 3) | 0) * 4;
        const dt = FN[f] * fx + FN[f + 1] * fy + FN[f + 2] * fz;
        if (dt > SMOOTH) {
          const w = FN[f + 3];
          sx += FN[f] * w;
          sy += FN[f + 1] * w;
          sz += FN[f + 2] * w;
        } else if (dt < -SMOOTH) {
          const w = FN[f + 3];
          sx -= FN[f] * w;
          sy -= FN[f + 1] * w;
          sz -= FN[f + 2] * w;
        }
      }
      if (sx * sx + sy * sy + sz * sz > 1e-24) put(adj[q], sx, sy, sz);
      else put(adj[q], fx, fy, fz);
    }
  }

  // --- pack into three.js-ready arrays ------------------------------------
  const position = new Float32Array(nv2 * 3);
  const normal = new Float32Array(nv2 * 3);
  const uv = new Float32Array(nv2 * 2);
  const color = new Uint8Array(nv2 * 3);
  const ao = new Uint8Array(nv2);
  const layer = new Uint16Array(nv2);
  const mat = new Uint8Array(nv2);
  for (let i = 0; i < nv2; i++) {
    const o = i * 4;
    position[i * 3] = P[o] * g[0];
    position[i * 3 + 1] = P[o + 1] * g[1];
    position[i * 3 + 2] = P[o + 2] * g[2];
    normal[i * 3] = N[o] / 127;
    normal[i * 3 + 1] = N[o + 1] / 127;
    normal[i * 3 + 2] = N[o + 2] / 127;
    uv[i * 2] = UV[i * 2] / 256;
    uv[i * 2 + 1] = UV[i * 2 + 1] / 256;
    color[i * 3] = C[o];
    color[i * 3 + 1] = C[o + 1];
    color[i * 3 + 2] = C[o + 2];
    ao[i] = C[o + 3];
    layer[i] = P[o + 3] & 2047;
    // flags byte keeps nat (4-5) and cutf (6); the layer word's top bit is
    // the "sheet" flag (view3d.js: p.w >= 32768).
    mat[i] = (F[i] & 0x70) | (P[o + 3] >= 32768 ? 1 : 0);
  }

  return { nv: nv2, position, normal, uv, color, ao, layer, mat, index: I };
}
