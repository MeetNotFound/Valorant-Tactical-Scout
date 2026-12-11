import axios from "axios";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

export const api = axios.create({
  baseURL: `${API_BASE}/api/v1`,
  headers: {
    "Content-Type": "application/json",
  },
});

export interface HeatmapPoint {
  x: number;
  y: number;
  z: number;
  intensity: number;
  agent?: string;
  ability?: string;
  round_count: number;
  sample_size: number;
}

export interface HeatmapResponse {
  map_id: string;
  points: HeatmapPoint[];
  /** Every ability in the filter window, regardless of `ability_name`. */
  abilities?: string[];
  total_rounds_analyzed: number;
}

export interface OperatorPosition {
  x: number;
  y: number;
  aggression_level: number;
  round_time_seconds: number;
  count: number;
  aim_x?: number | null;
  aim_y?: number | null;
}

export interface OperatorProfile {
  player_id: string;
  player_name?: string;
  agent?: string;
  operator_buy_rate: number;
  total_rounds: number;
  operator_rounds?: number;
  aggression_avg?: number | null;
  positions: OperatorPosition[];
  preferred_angles: any[];
}

export interface PlayerBrief {
  player_id: string;
  name?: string;
  team?: string;
}

export interface Evidence {
  total_matches_analyzed: number;
  total_rounds_analyzed: number;
  agents_covered: number;
  maps_covered: string[];
  data_source: string;
}

export interface Agent {
  agent_id: string;
  name: string;
  class_type?: string;
  glb_idle_path?: string;
  glb_walk_path?: string;
  glb_aim_path?: string;
  glb_cast_path?: string;
}

export interface Match {
  match_id: number;
  tournament?: string;
  stage?: string;
  scheduled_start?: string;
  team1_name?: string;
  team2_name?: string;
  map?: string;
  total_rounds: number;
  has_ability_supplement: boolean;
}

/** one game (map) of a match, from GET /matches/{id} */
export interface MatchGame {
  game_id: string;
  map_id: string;
  game_number?: number | null;
  /** rounds ingested for this game - bounds the round slider when focused */
  round_count: number;
}

/** GET /matches/{id}: a match with the games + roster needed to re-scope
 * the whole app (map, rounds, heat, replay, analysis) to it */
export interface MatchDetail extends Match {
  games: MatchGame[];
  players: PlayerBrief[];
}

/** one dropdown row of GET /matches/tournaments */
export interface TournamentBrief {
  tournament: string;
  match_count: number;
}

export interface MapBounds {
  map_id: string;
  name: string;
  /** [minX, minY] of every GRID position recorded for this map */
  grid_min?: [number, number];
  /** [maxX, maxY] of every GRID position recorded for this map */
  grid_max?: [number, number];
}

export async function getHeatmap(params: {
  map_id: string;
  side?: string;
  agent_id?: string;
  ability_name?: string;
  round_min?: number;
  round_max?: number;
  /** comma-separated match IDs; omit for "every match" */
  match_ids?: string;
}): Promise<HeatmapResponse> {
  const { data } = await api.get<HeatmapResponse>("/heatmap", { params });
  return data;
}

export async function getOperatorProfile(
  playerId: string,
  matchId?: number
): Promise<OperatorProfile> {
  const { data } = await api.get<OperatorProfile>(`/operator/${playerId}`, {
    params: matchId != null ? { match_id: matchId } : {},
  });
  return data;
}

export async function getPlayers(): Promise<PlayerBrief[]> {
  const { data } = await api.get<PlayerBrief[]>("/operator/players");
  return data;
}

export async function getEvidence(matchId?: number): Promise<Evidence> {
  const { data } = await api.get<Evidence>("/evidence", {
    params: matchId != null ? { match_id: matchId } : {},
  });
  return data;
}

export async function getAgents(): Promise<Agent[]> {
  const { data } = await api.get<Agent[]>("/agents");
  return data;
}

export async function getMatches(params?: {
  /** free-text: tournament, stage or team name */
  q?: string;
  tournament?: string;
  limit?: number;
  offset?: number;
}): Promise<Match[]> {
  const { data } = await api.get<Match[]>("/matches", { params });
  return data;
}

/** one match with its games + roster (match focus) */
export async function getMatch(matchId: number): Promise<MatchDetail> {
  const { data } = await api.get<MatchDetail>(`/matches/${matchId}`);
  return data;
}

export async function getTournaments(): Promise<TournamentBrief[]> {
  const { data } = await api.get<TournamentBrief[]>("/matches/tournaments");
  return data;
}

/** every distinct team name in ingested matches (anti-strat dropdown) */
export async function getTeams(): Promise<string[]> {
  const { data } = await api.get<string[]>("/matches/teams");
  return data;
}

export async function getMaps(): Promise<MapBounds[]> {
  const { data } = await api.get<MapBounds[]>("/maps");
  return data;
}

// --- round playback timeline ---------------------------------------------

export interface TimelinePlayer {
  player_id: string;
  name?: string;
  agent_id?: string;
  team_id?: string;
  side?: string;
}

export interface TimelineFrame {
  /** seconds after the round started */
  t: number;
  /** flat [x0, y0, x1, y1, ...] aligned to `players`; null = unknown */
  p: (number | null)[];
  /** flat aim direction [vx0, vy0, ...] from GRID `view` (pre-aim rays) */
  v?: (number | null)[];
}

export interface TimelineEvent {
  /** seconds after the round started */
  t: number;
  type: "ability" | "kill" | "plant" | "defuse" | "round_end";
  player_id?: string;
  target_id?: string;
  ability?: string;
  category?: string;
  x?: number;
  y?: number;
}

export interface RoundTimeline {
  map_id: string;
  round_number: number;
  game_id: string;
  match_id: number;
  duration_s: number;
  players: TimelinePlayer[];
  frames: TimelineFrame[];
  events: TimelineEvent[];
  winner_team_id?: string;
  bomb_planted: boolean;
}

export async function getTimeline(
  map_id: string,
  round_number: number,
  matchId?: number
): Promise<RoundTimeline> {
  const { data } = await api.get<RoundTimeline>("/timeline", {
    params: {
      map_id,
      round_number,
      ...(matchId != null ? { match_id: matchId } : {}),
    },
  });
  return data;
}

// --- anti-strat rules engine ---------------------------------------------

export interface AntiStratFinding {
  key: string;
  title: string;
  detail: string;
  severity: "good" | "info" | "warn";
  value?: number | null;
}

export interface AntiStratOut {
  team?: string | null;
  findings: AntiStratFinding[];
}

export async function getAntiStrat(
  team?: string,
  matchId?: number
): Promise<AntiStratOut> {
  const { data } = await api.get<AntiStratOut>("/antistrat", {
    params: {
      ...(team ? { team } : {}),
      ...(matchId != null ? { match_id: matchId } : {}),
    },
  });
  return data;
}

// --- coach playbook (localStorage) ---------------------------------------

export interface PlaybookState {
  mapId: string;
  agent: string;
  side: string;
  ability: string;
  player: string;
  roundFrom: number;
  roundTo: number;
  antiTeam: string;
  selfScout: boolean;
}

export interface PlaybookEntry {
  id: string;
  name: string;
  savedAt: number;
  notes: string;
  state: PlaybookState;
}

const PLAYBOOK_KEY = "valscout.playbooks.v1";

export function loadPlaybooks(): PlaybookEntry[] {
  try {
    const raw = localStorage.getItem(PLAYBOOK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePlaybooks(list: PlaybookEntry[]): void {
  try {
    localStorage.setItem(PLAYBOOK_KEY, JSON.stringify(list));
  } catch (err) {
    console.warn("Playbook storage full?", err);
  }
}