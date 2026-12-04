/**
 * Coordinate transformation between GRID esports telemetry (cm) and Three.js units.
 *
 * GRID positions are in centimetres within the game world.
 * We scale them to Three.js units and offset so the map is centered at (0, 0, 0).
 */

const SCALE = 0.1; // 100 cm = 1 Three.js unit

// Approximate center offsets per map (these should be tuned per map GLB)
// These place the map roughly centered in Three.js space
const MAP_OFFSETS: Record<string, { x: number; y: number }> = {
  Ascent: { x: 0, y: 0 },
  Haven: { x: 0, y: 0 },
  Bind: { x: 0, y: 0 },
  Split: { x: 0, y: 0 },
  Icebox: { x: 0, y: 0 },
  Lotus: { x: 0, y: 0 },
  Sunset: { x: 0, y: 0 },
  Pearl: { x: 0, y: 0 },
  Abyss: { x: 0, y: 0 },
  Breeze: { x: 0, y: 0 },
  Fracture: { x: 0, y: 0 },
  Corrode: { x: 0, y: 0 },
  Summit: { x: 0, y: 0 },
};

export function gridToThree(
  x: number,
  y: number,
  mapId: string,
  z: number = 0
): { x: number; y: number; z: number } {
  const offset = MAP_OFFSETS[mapId] || { x: 0, y: 0 };
  return {
    x: x * SCALE + offset.x,
    y: z * SCALE, // height (z in GRID -> y in Three.js)
    z: y * SCALE + offset.y,
  };
}

export function threeToGrid(
  x: number,
  z: number,
  mapId: string
): { x: number; y: number } {
  const offset = MAP_OFFSETS[mapId] || { x: 0, y: 0 };
  return {
    x: (x - offset.x) / SCALE,
    y: (z - offset.y) / SCALE,
  };
}