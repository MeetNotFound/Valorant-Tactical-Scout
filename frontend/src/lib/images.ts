import { MAP_IMAGES, PLAYER_PHOTOS, TEAM_LOGOS } from "./imagery";

/** local headshot for a player, or null when none was downloaded */
export function playerPhoto(playerId?: string | null): string | null {
  if (!playerId) return null;
  const id = String(playerId);
  return PLAYER_PHOTOS.has(id) ? `/img/players/${id}.png` : null;
}

/** local team logo keyed by the exact team name, or null */
export function teamLogo(name?: string | null): string | null {
  if (!name) return null;
  return TEAM_LOGOS[name.trim()] ?? null;
}

/** local map icon keyed by map_id (any casing), or null */
export function mapImage(mapId?: string | null): string | null {
  if (!mapId) return null;
  return MAP_IMAGES[String(mapId).toLowerCase()] ?? null;
}
