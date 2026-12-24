/**
 * Shared data + helpers for the dashboard shell.
 *
 * One hook pulls every dataset the four views need in parallel and hands
 * it down; views only format and filter. Everything here is live API
 * data - the design preview's hardcoded sample rows are gone.
 */
import { useEffect, useState } from "react";
import {
  getAntiStrat,
  getComps,
  getEvidence,
  getMapStats,
  getMatches,
  getPlayersStats,
  getStandings,
  AgentCompOut,
  AntiStratOut,
  Evidence,
  MapStat,
  Match,
  PlayerStat,
  StandingsOut,
} from "@/lib/api";

/** agent -> role; the agents table ships without class_type, and these
 * are stable public facts. Unknown/new agents fall back to "—" */
export const AGENT_ROLES: Record<string, string> = {
  jett: "Duelist",
  neon: "Duelist",
  raze: "Duelist",
  reyna: "Duelist",
  phoenix: "Duelist",
  yoru: "Duelist",
  iso: "Duelist",
  waylay: "Duelist",
  sova: "Initiator",
  fade: "Initiator",
  gekko: "Initiator",
  breach: "Initiator",
  skye: "Initiator",
  tejo: "Initiator",
  "kay/o": "Initiator",
  omen: "Controller",
  brimstone: "Controller",
  astra: "Controller",
  viper: "Controller",
  harbor: "Controller",
  clove: "Controller",
  sage: "Sentinel",
  cypher: "Sentinel",
  killjoy: "Sentinel",
  chamber: "Sentinel",
  deadlock: "Sentinel",
  vyse: "Sentinel",
};

export function agentRole(agentId?: string | null): string {
  if (!agentId) return "—";
  return AGENT_ROLES[agentId.toLowerCase()] ?? "—";
}

/** "haven" -> "Haven" (map ids and agent ids are lowercase in the DB) */
export function titleCase(s: string): string {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/** "Xeppaa" -> "XE" (two-letter monogram for the roster avatars) */
export function initials(name?: string | null): string {
  const clean = (name || "?").trim();
  return clean.slice(0, 2).toUpperCase();
}

/** "Cloud9" -> "C9", "Sentinels" -> "SEN", "Paper Rex" -> "PR" */
export function teamMono(name?: string | null): string {
  const words = (name || "?").trim().split(/\s+/).filter(Boolean);
  const first = words[0] || "?";
  const letters = (first.match(/[A-Za-zÀ-ÿ]+/g) || [""])[0];
  const digits = (first.match(/\d+/g) || []).join("");
  if (digits) return (letters.slice(0, 1) + digits).toUpperCase().slice(0, 4);
  if (words.length === 1) return (letters || first).slice(0, 3).toUpperCase();
  return words
    .slice(0, 2)
    .map((w) => (w.match(/[A-Za-zÀ-ÿ0-9]/g) || ["?"])[0])
    .join("")
    .toUpperCase();
}

/** ISO date -> "2 days ago" (or "just now", "in 3 days") */
export function relDate(iso?: string | null, short = false): string {
  if (!iso) return "date n/a";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "date n/a";
  const days = Math.round((then - Date.now()) / 86400000);
  const abs = Math.abs(days);
  if (abs < 1) return "today";
  if (short) return days > 0 ? `in ${abs}d` : `${abs}d`;
  if (days > 0) return `in ${abs} day${abs === 1 ? "" : "s"}`;
  return `${abs} day${abs === 1 ? "" : "s"} ago`;
}

/** "2026-09-02" -> "Sep 2" */
export function shortDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** 21834 -> "21.8k" for the stat tiles */
export function compact(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function pct(v?: number | null, digits = 0): string {
  if (v == null || Number.isNaN(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

/** does this series row involve Cloud9 (either side)? */
export function isC9Row(teamName?: string | null): boolean {
  return /cloud9/i.test(teamName || "");
}

/** Cloud9's side of a series result: "W" / "L" / null when undecided */
export function c9Result(m: {
  team1_name?: string;
  team2_name?: string;
  team1_id?: string;
  team2_id?: string;
  winner_team_id?: string | null;
}): "W" | "L" | null {
  if (!m.winner_team_id) return null;
  const c9id = isC9Row(m.team1_name) ? m.team1_id : m.team2_id;
  if (!c9id) return null;
  return String(m.winner_team_id) === String(c9id) ? "W" : "L";
}

/** the non-Cloud9 side of a C9 series (its opponent) */
export function opponentOf(m: {
  team1_name?: string;
  team2_name?: string;
}): string | null {
  if (isC9Row(m.team1_name)) return m.team2_name ?? null;
  if (isC9Row(m.team2_name)) return m.team1_name ?? null;
  return m.team2_name ?? null;
}

export interface ShellData {
  loading: boolean;
  /** true once the first fetch settled — reloads keep the current view on screen */
  loaded: boolean;
  error: string | null;
  evidence: Evidence | null;
  /** latest 60 series overall - the match browser */
  recentAll: Match[];
  /** latest 50 Cloud9 series - hero card + recent form */
  c9: Match[];
  /** roster table, top 100 by games */
  playersAll: PlayerStat[];
  /** Cloud9 roster for the overview card */
  playersC9: PlayerStat[];
  mapStats: MapStat[];
  comps: AgentCompOut | null;
  notes: AntiStratOut | null;
  standings: StandingsOut | null;
  /** every game in the dataset (sum of per-map games) - pick-rate base */
  totalGames: number;
  reload: () => void;
}

const EMPTY: Omit<ShellData, "reload"> = {
  loading: true,
  loaded: false,
  error: null,
  evidence: null,
  recentAll: [],
  c9: [],
  playersAll: [],
  playersC9: [],
  mapStats: [],
  comps: null,
  notes: null,
  standings: null,
  totalGames: 0,
};

function fulfilled<T>(r: PromiseSettledResult<T>, fallback: T): T {
  return r.status === "fulfilled" ? r.value : fallback;
}

export function useShellData(): ShellData {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<Omit<ShellData, "reload">>(EMPTY);

  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));

    Promise.allSettled([
      getEvidence(),
      getMatches({ limit: 1000 }),
      getMatches({ q: "Cloud9", limit: 50 }),
      getPlayersStats({ limit: 1000 }),
      getPlayersStats({ team: "Cloud9", limit: 8 }),
      getMapStats(),
      getComps({ min_games: 1, limit: 50 }),
      getAntiStrat(),
      getStandings({}),
    ]).then((r) => {
      if (!alive) return;
      const [evidence, all, c9, playersAll, playersC9, mapStats, comps, notes, standings] =
        r as [
          PromiseSettledResult<Evidence>,
          PromiseSettledResult<Match[]>,
          PromiseSettledResult<Match[]>,
          PromiseSettledResult<PlayerStat[]>,
          PromiseSettledResult<PlayerStat[]>,
          PromiseSettledResult<MapStat[]>,
          PromiseSettledResult<AgentCompOut>,
          PromiseSettledResult<AntiStratOut>,
          PromiseSettledResult<StandingsOut>,
        ];
      // the match list is the page's spine: without it show a retry screen
      const error =
        all.status === "rejected"
          ? `Could not reach the API (${String(
              (all as PromiseRejectedResult).reason?.message || "request failed"
            )})`
          : null;
      const mapStatsVal = fulfilled(mapStats, []);
      setState({
        loading: false,
        loaded: true,
        error,
        evidence: fulfilled(evidence, null),
        recentAll: fulfilled(all, []),
        c9: fulfilled(c9, []),
        playersAll: fulfilled(playersAll, []),
        playersC9: fulfilled(playersC9, []),
        mapStats: mapStatsVal,
        comps: fulfilled(comps, null),
        notes: fulfilled(notes, null),
        standings: fulfilled(standings, null),
        totalGames: mapStatsVal.reduce((n, m) => n + m.games, 0),
      });
    });

    return () => {
      alive = false;
    };
  }, [tick]);

  return { ...state, reload: () => setTick((t) => t + 1) };
}
