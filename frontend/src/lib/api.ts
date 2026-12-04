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
  total_rounds_analyzed: number;
}

export interface OperatorPosition {
  x: number;
  y: number;
  aggression_level: number;
  round_time_seconds: number;
  count: number;
}

export interface OperatorProfile {
  player_id: string;
  player_name?: string;
  agent?: string;
  operator_buy_rate: number;
  total_rounds: number;
  positions: OperatorPosition[];
  preferred_angles: any[];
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
  team1_name?: string;
  team2_name?: string;
  map?: string;
  total_rounds: number;
  has_ability_supplement: boolean;
}

export async function getHeatmap(params: {
  map_id: string;
  side?: string;
  agent_id?: string;
  ability_name?: string;
  round_min?: number;
  round_max?: number;
}): Promise<HeatmapResponse> {
  const { data } = api.get<HeatmapResponse>("/heatmap", { params });
  return data;
}

export async function getOperatorProfile(playerId: string): Promise<OperatorProfile> {
  const { data } = api.get<OperatorProfile>(`/operator/${playerId}`);
  return data;
}

export async function getEvidence(): Promise<Evidence> {
  const { data } = api.get<Evidence>("/evidence");
  return data;
}

export async function getAgents(): Promise<Agent[]> {
  const { data } = api.get<Agent[]>("/agents");
  return data;
}

export async function getMatches(): Promise<Match[]> {
  const { data } = api.get<Match[]>("/matches");
  return data;
}