import axios from "axios";

// The base may be a bare hostname: Render exposes RENDER_EXTERNAL_HOSTNAME
// through a blueprint reference, which cannot prepend a scheme. Assume
// https for scheme-less values; local compose always passes a full URL.
const RAW_BASE =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
const API_BASE = /^https?:\/\//.test(RAW_BASE)
  ? RAW_BASE
  : `https://${RAW_BASE}`;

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
  team1_id?: string;
  team2_id?: string;
  map?: string;
  /** map names in game order, filled by the list/detail endpoints */
  maps?: string[];
  total_rounds: number;
  has_ability_supplement: boolean;
  /** series score (maps won), derived from game winners */
  team1_score: number;
  team2_score: number;
  winner_team_id?: string | null;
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

/** one row of the sortable roster table (bulk stats, see /players/stats) */
export interface PlayerStat {
  player_id: string;
  name?: string | null;
  team?: string | null;
  /** every side this player played for, most games first */
  teams?: string[];
  games: number;
  rounds: number;
  wins: number;
  losses: number;
  win_rate?: number | null;
  kills: number;
  deaths: number;
  assists: number;
  kd?: number | null;
  kda?: number | null;
  /** average damage per round - the honest stand-in for ACS */
  adr?: number | null;
  hs_rate?: number | null;
  multikills: number;
  top_agent_id?: string | null;
  top_agent?: string | null;
  role?: string | null;
}

export async function getPlayersStats(params?: {
  limit?: number;
  sort?: string;
  team?: string;
}): Promise<PlayerStat[]> {
  const { data } = await api.get<PlayerStat[]>("/operator/players/stats", {
    params,
  });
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

/** how a map plays: series count + attack/defense round split */
export interface MapStat {
  map_id: string;
  name: string;
  games: number;
  rounds: number;
  atk_won: number;
  def_won: number;
  atk_win_rate?: number | null;
  def_win_rate?: number | null;
}

export async function getMapStats(): Promise<MapStat[]> {
  const { data } = await api.get<MapStat[]>("/maps/stats");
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

// --- round & series analytics (momentum, duels, economy, comps, ...) ------

/** shared scoping params: omit all = whole dataset */
export interface AnalyticsScope {
  match_id?: number;
  map_id?: string;
  team?: string;
  tournament?: string;
}

export interface MomentumPoint {
  round_index: number;
  game_id: string;
  round_number: number;
  winner_team_id?: string | null;
  win_type?: string | null;
  team1_wins: number;
  team2_wins: number;
  /** team1's share of rounds won in the trailing window (0..1), null early */
  momentum?: number | null;
}

export interface MomentumOut {
  team1_id?: string | null;
  team1_name?: string | null;
  team2_id?: string | null;
  team2_name?: string | null;
  window: number;
  points: MomentumPoint[];
}

export interface OpeningDuelsOut {
  rounds_with_first_blood: number;
  first_bloods_team1: number;
  first_bloods_team2: number;
  team1_first_blood_rate?: number | null;
  converted_team1: number;
  converted_team2: number;
  conversion_rate?: number | null;
  attack_fb_rounds: number;
  attack_fb_won: number;
  defend_fb_rounds: number;
  defend_fb_won: number;
  by_weapon: { weapon: string; count: number; win_rate?: number | null }[];
  top_openers: {
    player_id: string;
    name?: string | null;
    first_bloods: number;
    conversion?: number | null;
  }[];
}

export interface PostPlantOut {
  rounds_planted: number;
  total_rounds: number;
  plant_rate?: number | null;
  post_plant_won: number;
  post_plant_win_rate?: number | null;
  defuses: number;
  defuse_rate?: number | null;
  by_win_type: { win_type: string; count: number }[];
  by_team: {
    team_id: string;
    name?: string | null;
    planted: number;
    held: number;
    hold_rate?: number | null;
  }[];
}

export interface BuyTier {
  tier: string;
  rounds: number;
  wins: number;
  win_rate?: number | null;
  avg_loadout?: number | null;
  avg_money?: number | null;
}

export interface EconomyOut {
  total_rounds: number;
  tiers: BuyTier[];
  advantage_buckets: {
    bucket: string;
    rounds: number;
    win_rate?: number | null;
  }[];
  attack_win_rate?: number | null;
  defend_win_rate?: number | null;
  eco_upsets: number;
  full_buy_rounds: number;
}

export interface SandboxOutcome {
  win_rate?: number | null;
  rounds: number;
  alternatives: { tier: string; win_rate?: number | null; rounds: number }[];
  side_win_rate?: number | null;
  note?: string | null;
}

export interface PlayerCareerGame {
  match_id: number;
  game_id: string;
  map_id?: string | null;
  tournament?: string | null;
  scheduled_start?: string | null;
  team_id?: string | null;
  opponent?: string | null;
  agent_id?: string | null;
  won?: boolean | null;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  damage_dealt: number;
  multikills: number;
}

export interface PlayerCareer {
  player_id: string;
  name?: string | null;
  team?: string | null;
  games: number;
  rounds: number;
  wins: number;
  losses: number;
  win_rate?: number | null;
  kills: number;
  deaths: number;
  assists: number;
  kda?: number | null;
  kd?: number | null;
  headshots: number;
  hs_rate?: number | null;
  avg_damage?: number | null;
  multikills: number;
  first_bloods: number;
  first_blood_deaths: number;
  by_map: {
    map_id: string;
    games: number;
    wins: number;
    win_rate?: number | null;
    kd?: number | null;
  }[];
  by_agent: {
    agent_id: string;
    name?: string | null;
    games: number;
    wins: number;
    win_rate?: number | null;
    kd?: number | null;
  }[];
  recent_games: PlayerCareerGame[];
}

export interface Comp {
  agents: string[];
  games: number;
  wins: number;
  win_rate?: number | null;
  maps: string[];
}

export interface AgentCompOut {
  map_id?: string | null;
  min_games: number;
  /** team-games with roster data (up to 2 per game) - pick-rate denominator */
  team_games?: number;
  comps: Comp[];
  agents: {
    agent_id: string;
    name?: string | null;
    games: number;
    wins: number;
    win_rate?: number | null;
  }[];
  pairings: {
    a: string;
    b: string;
    games: number;
    win_rate: number;
    lift: number;
  }[];
}

export interface StandingsRow {
  team_id: string;
  team_name?: string | null;
  matches_played: number;
  wins: number;
  losses: number;
  maps_won: number;
  maps_lost: number;
  rounds_won: number;
  rounds_lost: number;
  round_diff: number;
  points: number;
}

export interface StandingsOut {
  tournament?: string | null;
  stage?: string | null;
  rows: StandingsRow[];
}

export interface CompareOut {
  team_a: string;
  team_b: string;
  team_a_name?: string | null;
  team_b_name?: string | null;
  series_played: number;
  series_a_wins: number;
  series_b_wins: number;
  maps_a_wins: number;
  maps_b_wins: number;
  rounds_a_won: number;
  rounds_b_won: number;
  first_blood_a: number;
  first_blood_b: number;
  matches: {
    match_id: number;
    tournament?: string | null;
    stage?: string | null;
    scheduled_start?: string | null;
    score_a: number;
    score_b: number;
    winner_a?: boolean | null;
  }[];
}

export async function getMomentum(
  scope: AnalyticsScope & { window?: number; limit?: number }
): Promise<MomentumOut> {
  const { data } = await api.get<MomentumOut>("/matches/momentum", {
    params: scope,
  });
  return data;
}

export async function getOpening(scope: AnalyticsScope): Promise<OpeningDuelsOut> {
  const { data } = await api.get<OpeningDuelsOut>("/matches/opening", {
    params: scope,
  });
  return data;
}

export function getPostPlant(scope: AnalyticsScope): Promise<PostPlantOut> {
  return api.get<PostPlantOut>("/matches/postplant", { params: scope }).then(
    (r) => r.data
  );
}

export function getEconomy(scope: AnalyticsScope): Promise<EconomyOut> {
  return api.get<EconomyOut>("/matches/economy", { params: scope }).then(
    (r) => r.data
  );
}

export function getSandbox(params: {
  side: string;
  my_tier: string;
  opp_tier: string;
  map_id?: string;
  match_id?: number;
  round_number?: number;
  agent_id?: string;
}): Promise<SandboxOutcome> {
  return api.get<SandboxOutcome>("/matches/sandbox", { params }).then(
    (r) => r.data
  );
}

export function getPlayerCareer(playerId: string): Promise<PlayerCareer> {
  return api
    .get<PlayerCareer>(`/players/${encodeURIComponent(playerId)}/career`)
    .then((r) => r.data);
}

export function getComps(params: {
  map_id?: string;
  match_id?: number;
  min_games?: number;
  limit?: number;
}): Promise<AgentCompOut> {
  return api.get<AgentCompOut>("/matches/comps", { params }).then((r) => r.data);
}

export function getStandings(params: {
  tournament?: string;
  stage?: string;
}): Promise<StandingsOut> {
  return api.get<StandingsOut>("/matches/standings", { params }).then(
    (r) => r.data
  );
}

export function getCompare(teamA: string, teamB: string): Promise<CompareOut> {
  return api
    .get<CompareOut>("/matches/compare", { params: { team_a: teamA, team_b: teamB } })
    .then((r) => r.data);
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

// --- ML: round win-probability model --------------------------------------

export interface MLStatus {
  ready: boolean;
  retraining?: boolean;
  reason?: string | null;
  n_samples?: number | null;
  auc?: number | null;
  accuracy?: number | null;
  trained_at?: string | null;
  fingerprint?: string | null;
}

export interface MLContribution {
  key: string;
  label: string;
  value: number;
  /** percentage points this feature added to P(attacker) */
  pp: number;
}

export interface MLCounterfactual {
  key: string;
  label: string;
  p: number;
  delta_pp: number;
}

export interface RoundML {
  ready: boolean;
  reason?: string | null;
  game_id: string;
  round_number: number;
  map_id?: string | null;
  attacker_team_id?: string | null;
  defender_team_id?: string | null;
  winner_team_id?: string | null;
  p_attacker?: number | null;
  p_defender?: number | null;
  contributions: MLContribution[];
  counterfactuals: MLCounterfactual[];
  n_samples?: number | null;
  auc?: number | null;
}

export interface GameRoundPoint {
  round: number;
  p: number;
  predicted_attacker: boolean;
  attacker_won?: boolean | null;
}

export interface GameML {
  ready: boolean;
  reason?: string | null;
  game_id: string;
  map_id?: string | null;
  points: GameRoundPoint[];
  n_samples?: number | null;
  auc?: number | null;
}

export interface MLFact {
  key: string;
  label: string;
  value: string;
  detail: string;
}

export interface MLInsights {
  ready: boolean;
  team: string;
  rounds: number;
  facts: MLFact[];
  model?: MLStatus | null;
}

export interface MLRibbon {
  ready: boolean;
  reason?: string | null;
  game_id: string;
  round_number: number;
  duration_s: number;
  points: { t: number; p: number }[];
  fb_t?: number | null;
  plant_t?: number | null;
  baseline_p?: number | null;
}

/** Workspace scope shared by every ML call: the same map/round/match triple
 * the timeline uses, so model output always describes what's on screen. */
export interface MLScope {
  map_id?: string;
  round_number?: number;
  match_id?: number;
}

export function getMLStatus(): Promise<MLStatus> {
  return api.get<MLStatus>("/ml/model").then((r) => r.data);
}

export function getRoundML(scope: MLScope): Promise<RoundML> {
  return api.get<RoundML>("/ml/round", { params: scope }).then((r) => r.data);
}

export function getMLGame(scope: MLScope): Promise<GameML> {
  return api.get<GameML>("/ml/game", { params: scope }).then((r) => r.data);
}

export function getMLRibbon(scope: MLScope): Promise<MLRibbon> {
  return api.get<MLRibbon>("/ml/ribbon", { params: scope }).then((r) => r.data);
}

export function getMLInsights(team: string): Promise<MLInsights> {
  return api.get<MLInsights>("/ml/insights", { params: { team } }).then(
    (r) => r.data
  );
}