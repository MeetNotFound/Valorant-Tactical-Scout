import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Map3D from "@/components/Map3D";
import FilterBar from "@/components/FilterBar";
import EvidencePanel from "@/components/EvidencePanel";
import OperatorPanel from "@/components/OperatorPanel";
import Timeline from "@/components/Timeline";
import AntiStratPanel from "@/components/AntiStratPanel";
import PlaybookPanel from "@/components/PlaybookPanel";
import MatchPanel from "@/components/MatchPanel";
import TopSearch from "@/components/TopSearch";
import AnalyticsPanel, {
  Tab as AnalyticsTab,
  parseTab,
} from "@/components/AnalyticsPanel";
import CareerPanel from "@/components/CareerPanel";
import MLPanel from "@/components/MLPanel";
import ExportMenu from "@/components/ExportMenu";
import ToastHost, { toast } from "@/components/Toast";
import {
  getHeatmap,
  getEvidence,
  getAgents,
  getOperatorProfile,
  getPlayers,
  getTimeline,
  getAntiStrat,
  getMatches,
  getMatch,
  getTournaments,
  getTeams,
  getMLGame,
  getMLRibbon,
  AntiStratOut,
  GameML,
  HeatmapPoint,
  Match,
  MatchDetail,
  MLRibbon,
  PlayerBrief,
  PlaybookState,
  RoundTimeline,
  TournamentBrief,
} from "@/lib/api";
import {
  loadFocusId,
  readUrlState,
  saveFocusId,
  writeUrlState,
} from "@/lib/urlState";

const DEFAULT_MAP = "Ascent";
/** Self-Scout mode analyses this team (the hackathon's own org) */
const SELF_SCOUT_TEAM = "Cloud9";
const ALL_MAPS = [
  DEFAULT_MAP,
  "Haven",
  "Bind",
  "Split",
  "Icebox",
  "Lotus",
  "Sunset",
  "Pearl",
  "Abyss",
  "Breeze",
  "Fracture",
  "Corrode",
];

/** DB map ids are lowercase ("abyss"); the UI, callouts assets and the map
 * dropdown use the canonical casing ("Abyss"). Match focus receives the raw
 * DB id, so put it back in UI form before it drives the map. */
function toUiMapId(raw: string): string {
  const hit = ALL_MAPS.find((m) => m.toLowerCase() === (raw || "").toLowerCase());
  if (hit) return hit;
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase() : raw;
}

const Dashboard: React.FC = () => {
  const [mapId, setMapId] = useState(DEFAULT_MAP);
  const [selectedAgent, setSelectedAgent] = useState("all");
  const [selectedSide, setSelectedSide] = useState("all");
  const [currentRound, setCurrentRound] = useState(1);
  const [totalRounds, setTotalRounds] = useState(24);
  const [isPlaying, setIsPlaying] = useState(false);
  const [heatmapPoints, setHeatmapPoints] = useState<HeatmapPoint[]>([]);
  const [evidence, setEvidence] = useState<any>(null);
  const [agents, setAgents] = useState<any[]>([]);
  const [operatorProfile, setOperatorProfile] = useState<any>(null);
  /** roster players, feeds the Operator profiler picker */
  const [players, setPlayers] = useState<PlayerBrief[]>([]);
  const [selectedPlayer, setSelectedPlayer] = useState("all");
  /** heatmap filters: ability is applied client-side (keeps the list stable),
   * the round window has to go to the API (points are pre-aggregated) */
  const [selectedAbility, setSelectedAbility] = useState("all");
  const [abilities, setAbilities] = useState<string[]>([]);
  const [roundRange, setRoundRange] = useState<{ from: number; to: number } | null>(
    null
  );
  const [loading, setLoading] = useState(false);
  /** only the very first load gets the full-screen spinner; refetching on
   * every round tick used to flash it over the map while playing */
  const [booting, setBooting] = useState(true);
  /** per-round replay data (positions + actions), null while loading/absent */
  const [timeline, setTimeline] = useState<RoundTimeline | null>(null);
  /** 0..1 through the current round, reported by the map's playback clock */
  const [progress, setProgress] = useState(0);
  /** scrub requests: each drag of the round's time slider bumps `seq` so the
   * map re-seeks even when the same second is picked twice */
  const [seekReq, setSeekReq] = useState<{ t: number; seq: number } | null>(
    null
  );
  // --- coach tools --------------------------------------------------------
  const [antiOpen, setAntiOpen] = useState(false);
  const [antiTeam, setAntiTeam] = useState("all");
  const [antiStrat, setAntiStrat] = useState<AntiStratOut | null>(null);
  const [antiLoading, setAntiLoading] = useState(false);
  /** every team name seen in ingested matches (anti-strat dropdown) */
  const [teams, setTeams] = useState<string[]>([]);
  const [selfScout, setSelfScout] = useState(false);
  const [playbookOpen, setPlaybookOpen] = useState(false);

  // --- match browser ------------------------------------------------------
  const [matchesOpen, setMatchesOpen] = useState(false);
  /** current list (search + tournament filtered, newest first) */
  const [matches, setMatches] = useState<Match[]>([]);
  const [tournaments, setTournaments] = useState<TournamentBrief[]>([]);
  const [matchQuery, setMatchQuery] = useState("");
  const [tournament, setTournament] = useState("all");
  /** null = every match feeds the heatmap; ids = explicit scope */
  const [selectedMatchIds, setSelectedMatchIds] = useState<number[] | null>(
    null
  );
  const [matchListLoading, setMatchListLoading] = useState(false);
  /** round replay rate: 0.5 = slow-mo, 1 = default, 4 = fast */
  const [speed, setSpeed] = useState(1);
  /** match focus: picked from the top search - every panel (map, rounds,
   * heat, replay, evidence, anti-strat, operator) re-scopes to it while set */
  const [focusedMatch, setFocusedMatch] = useState<MatchDetail | null>(null);

  // --- feature-batch panels ------------------------------------------------
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  /** active analytics tab - owned here so it can be shared via the URL */
  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTab>("momentum");
  const [careerOpen, setCareerOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  // --- ML layer (round win-probability model) ------------------------------
  /** round-model panel open state */
  const [modelOpen, setModelOpen] = useState(false);
  /** the model's baseline P(attacker) for every round of the scoped match */
  const [mlGame, setMlGame] = useState<GameML | null>(null);
  /** P(attacker) resampled through the round's events (first blood, plant) */
  const [mlRibbon, setMlRibbon] = useState<MLRibbon | null>(null);
  /** guards the URL writer until the boot restore has read the query string
   * (otherwise the first render would wipe `?match=...` before it's used) */
  const [urlReady, setUrlReady] = useState(false);
  const bootedRef = useRef(false);

  /** Fingerprint of the filters the heat layer is fetched for. A response is
   * discarded unless this still matches at the moment it lands: without that
   * rule the unfiltered boot request races the match-focus handler, and its
   * `total_rounds_analyzed` (every round in the dataset) lands *after* focus
   * pinned the slider to the match's own rounds - the focused view then read
   * "Round 1 / 3801" over a 49-round match. Comparing at settle time rather
   * than capture time makes the outcome order-independent. */
  const heatScope = JSON.stringify([
    mapId,
    selectedAgent,
    selectedSide,
    selectedAbility,
    roundRange,
    selectedMatchIds,
  ]);
  const heatScopeRef = useRef(heatScope);
  heatScopeRef.current = heatScope;

  const durationS = timeline?.duration_s ?? 0;
  const playheadS = progress * durationS;

  const handleSeek = useCallback(
    (t: number) => {
      setSeekReq((prev) => ({ t, seq: (prev?.seq ?? 0) + 1 }));
      // Move the slider thumb immediately; the map confirms on its next tick.
      if (durationS > 0) setProgress(Math.min(1, Math.max(0, t / durationS)));
    },
    [durationS]
  );

  const fetchHeatmap = useCallback(async () => {
    // The scope this request is issued under; a response only applies while
    // the screen still shows that scope (see heatScope for the race).
    const scope = heatScope;
    const superseded = () => scope !== heatScopeRef.current;
    setLoading(true);
    try {
      // Fetched per map/agent/side/round-window only: the points are a static
      // "where does utility land" layer, and refetching them on every round
      // tick was a wasted request each time the replay advanced (rounds play
      // back in ~30s, the legacy stepper ticks every 1.5s).
      const data = await getHeatmap({
        map_id: mapId,
        side: selectedSide === "all" ? undefined : selectedSide,
        agent_id: selectedAgent === "all" ? undefined : selectedAgent,
        ability_name: selectedAbility === "all" ? undefined : selectedAbility,
        ...(roundRange
          ? { round_min: roundRange.from, round_max: roundRange.to }
          : {}),
        // absent = every match; an active scope sends its exact id list
        ...(selectedMatchIds
          ? { match_ids: selectedMatchIds.join(",") }
          : {}),
      });
      if (superseded()) return;
      setHeatmapPoints(data.points);
      // Remember every ability this map has seen (accumulated, because a
      // narrow agent filter would otherwise collapse the dropdown to a
      // single entry). The API returns the window's full ability list even
      // while the points themselves are filtered by one of them.
      const seen = data.abilities?.length
        ? data.abilities
        : data.points.map((p) => p.ability);
      setAbilities((prev) => {
        const next = prev.slice();
        for (const a of seen) {
          if (a && !next.includes(a)) next.push(a);
        }
        return next.sort();
      });
      // `total_rounds_analyzed` counts rounds *inside the filter window* -
      // only the fully unfiltered view may rebind the round slider's bounds.
      if (
        !roundRange &&
        selectedAgent === "all" &&
        selectedSide === "all" &&
        selectedMatchIds === null
      ) {
        setTotalRounds(data.total_rounds_analyzed || 24);
      }
    } catch (err) {
      // A superseded request's failure is nobody's business: the request
      // that still owns the scope owns the error surface too.
      if (!superseded()) toast.fromError("Heatmap failed to load", err);
    } finally {
      // Same rule for the spinner - a stale response landing last must not
      // hide the state of the request that replaced it.
      if (!superseded()) {
        setLoading(false);
        setBooting(false);
      }
    }
  }, [
    mapId,
    selectedAgent,
    selectedSide,
    selectedAbility,
    roundRange,
    selectedMatchIds,
  ]);

  const fetchEvidence = useCallback(async (matchId?: number) => {
    try {
      const data = await getEvidence(matchId);
      setEvidence(data);
    } catch (err) {
      toast.fromError("Evidence failed to load", err);
    }
  }, []);

  const fetchAgents = useCallback(async () => {
    try {
      const data = await getAgents();
      setAgents(data);
    } catch (err) {
      console.error("Failed to fetch agents", err);
    }
  }, []);

  // Drop the previous map's heat cells the moment the map changes: the
  // fetch is async, and Map3D would otherwise build a layer from the old
  // map's points against the new map's fit — visible as a half-map flash
  // of misplaced dots while the switch settles.
  useEffect(() => {
    setHeatmapPoints([]);
  }, [mapId]);

  // Match browser list: fetched while the panel is open, debounced on the
  // free-text query so typing "Masters" doesn't fire a request per keystroke.
  useEffect(() => {
    if (!matchesOpen) return;
    const timer = window.setTimeout(
      async () => {
        setMatchListLoading(true);
        try {
          const data = await getMatches({
            q: matchQuery || undefined,
            tournament: tournament !== "all" ? tournament : undefined,
            limit: 1000,
          });
          setMatches(data);
        } catch (err) {
          toast.fromError("Match list failed to load", err);
        } finally {
          setMatchListLoading(false);
        }
      },
      matchQuery ? 300 : 0
    );
    return () => window.clearTimeout(timer);
  }, [matchesOpen, matchQuery, tournament]);

  /** picking a tournament scopes the heatmap to all of its matches at once */
  const handleTournamentChange = useCallback((t: string) => {
    setTournament(t);
    if (t === "all") {
      setSelectedMatchIds(null);
      return;
    }
    getMatches({ tournament: t, limit: 1000 })
      .then((ms) => setSelectedMatchIds(ms.map((m) => m.match_id)))
      .catch((err) => console.warn("Failed to scope tournament", err));
  }, []);

  /** unchecking from "all matches" builds the set from what's on screen */
  const handleToggleMatch = useCallback(
    (id: number) => {
      // a manual scope edit takes over from the search-bar focus
      setFocusedMatch(null);
      setSelectedMatchIds((prev) => {
        const base = prev ?? matches.map((m) => m.match_id);
        return base.includes(id)
          ? base.filter((x) => x !== id)
          : [...base, id];
      });
    },
    [matches]
  );

  const handleSelectShown = useCallback(() => {
    setFocusedMatch(null);
    setSelectedMatchIds(matches.map((m) => m.match_id));
  }, [matches]);

  const handleResetMatches = useCallback(() => {
    setFocusedMatch(null);
    setTournament("all");
    setSelectedMatchIds(null);
  }, []);

  /** Google-style pick from the top search: re-scope the entire app to
   * this one match - map, round 1, round counter, heat, replay, evidence,
   * anti-strat and operator profile all follow. Returns whether the focus
   * was applied (the URL boot-restore relies on it). */
  const handleSelectMatch = useCallback(
    async (m: Match, preferredMapId?: string): Promise<boolean> => {
      try {
        const detail = await getMatch(m.match_id);
        // A shared link can name a specific map of this match. Resolve the game
        // from it so mapId and the round slider's bound always describe the
        // *same* game - taking games[0] here and letting the caller swap the map
        // afterwards left the slider offering rounds the displayed map lacks
        // (a Pearl link inherited Ascent's 21 rounds; Pearl has 15, so rounds
        // 16-21 404'd and the replay showed nothing).
        const wanted = preferredMapId ? toUiMapId(preferredMapId) : null;
        const game =
          (wanted
            ? detail.games.find((g) => toUiMapId(g.map_id) === wanted)
            : undefined) ??
          detail.games[0] ??
          null;
        setFocusedMatch(detail);
        // heat: exactly this match (the map-change effect drops stale cells)
        setSelectedMatchIds([m.match_id]);
        // fresh context: drop filters that described the previous view
        setIsPlaying(false);
        setSeekReq(null);
        setProgress(0);
        setSelectedAgent("all");
        setSelectedSide("all");
        setSelectedAbility("all");
        setRoundRange(null);
        setSelectedPlayer("all");
        setCurrentRound(1);
        // anti-strat dropdown only offers this match's two sides: keep the
        // current pick when that team plays here, otherwise default to team 1
        setAntiTeam((prev) =>
          prev === detail.team1_name || prev === detail.team2_name
            ? prev
            : detail.team1_name ?? detail.team2_name ?? "all"
        );
        if (game) {
          setMapId(toUiMapId(game.map_id));
          setTotalRounds(game.round_count || 24);
        }
        return true;
      } catch (err) {
        toast.fromError("Failed to focus match", err);
        return false;
      }
    },
    []
  );

  /** back to the whole dataset (chip ✕) */
  const handleClearFocus = useCallback(() => {
    setFocusedMatch(null);
    setTournament("all");
    setSelectedMatchIds(null);
  }, []);

  // --- shareable URLs + persisted focus -----------------------------------
  // Boot restore: the query string wins over localStorage, so a shared link
  // reproduces the sender's exact view (focus first, then the filters the
  // focus handler would otherwise reset to defaults).
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    (async () => {
      const url = readUrlState();
      const focusId = url.match ?? loadFocusId();
      let focused = false;
      if (focusId) {
        // pass url.map so the focus handler picks *that* game of the match -
        // its round_count is what bounds the slider
        const ok = await handleSelectMatch(
          { match_id: focusId } as Match,
          url.map
        );
        if (ok) focused = true;
        else saveFocusId(null);
      }
      // Only an unfocused view takes its map from the URL: when focused, the
      // handler above already chose a map *and* the matching round bound, and
      // overwriting the map here would desync them again.
      if (url.map && !focused) setMapId(toUiMapId(url.map));
      if (url.agent) setSelectedAgent(url.agent);
      if (url.side) setSelectedSide(url.side);
      if (url.ability) setSelectedAbility(url.ability);
      if (url.player) setSelectedPlayer(url.player);
      if (url.from && url.to && url.from <= url.to)
        setRoundRange({ from: url.from, to: url.to });
      // a tournament scope only applies when no single match is pinned
      if (url.tournament && url.tournament !== "all" && !focused) {
        handleTournamentChange(url.tournament);
      }
      // a deep-linked tab implies the panel is open - otherwise the param
      // would be read and then invisible
      if (url.tab) {
        setAnalyticsTab(parseTab(url.tab));
        setAnalyticsOpen(true);
      }
      setUrlReady(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // mirror every meaningful filter into the URL + keep the focused match id
  // in localStorage so a reload lands back on the same view
  useEffect(() => {
    if (!urlReady) return;
    writeUrlState({
      map: mapId,
      agent: selectedAgent,
      side: selectedSide,
      ability: selectedAbility,
      player: selectedPlayer,
      from: roundRange?.from,
      to: roundRange?.to,
      match: focusedMatch?.match_id,
      tournament,
      // absent when the panel is closed, so a closed panel never pins a tab
      tab: analyticsOpen ? analyticsTab : undefined,
    });
    saveFocusId(focusedMatch?.match_id ?? null);
  }, [
    urlReady,
    mapId,
    selectedAgent,
    selectedSide,
    selectedAbility,
    selectedPlayer,
    roundRange,
    focusedMatch,
    tournament,
    analyticsOpen,
    analyticsTab,
  ]);

  useEffect(() => {
    fetchHeatmap();
    fetchAgents();
    getPlayers()
      .then(setPlayers)
      .catch((err) => toast.fromError("Players failed to load", err));
    getTeams()
      .then(setTeams)
      .catch((err) => toast.fromError("Teams failed to load", err));
    getTournaments()
      .then(setTournaments)
      .catch((err) => toast.fromError("Tournaments failed to load", err));
  }, [fetchHeatmap, fetchAgents]);

  // Evidence follows the match focus: whole dataset normally, the focused
  // match's own counts while a search suggestion is pinned.
  useEffect(() => {
    fetchEvidence(focusedMatch?.match_id);
  }, [fetchEvidence, focusedMatch]);

  // Anti-strat: refetch whenever the panel opens, the team changes, or the
  // match focus changes (a focused match pins every rule to its rounds).
  useEffect(() => {
    if (!antiOpen) return;
    let cancelled = false;
    setAntiLoading(true);
    getAntiStrat(
      antiTeam === "all" ? undefined : antiTeam,
      focusedMatch?.match_id
    )
      .then((d) => {
        if (!cancelled) setAntiStrat(d);
      })
      .catch((err) => {
        toast.fromError("Anti-strat failed", err);
        if (!cancelled) setAntiStrat(null);
      })
      .finally(() => {
        if (!cancelled) setAntiLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [antiOpen, antiTeam, focusedMatch]);

  // Operator profiler: pick a player in the filter bar to open their profile.
  // While a match is focused the profile counts only that match's rounds.
  useEffect(() => {
    if (selectedPlayer === "all") {
      setOperatorProfile(null);
      return;
    }
    let cancelled = false;
    getOperatorProfile(selectedPlayer, focusedMatch?.match_id)
      .then((p) => {
        if (!cancelled) setOperatorProfile(p);
      })
      .catch((err) => {
        console.warn(`No operator profile for ${selectedPlayer}`, err);
        if (!cancelled) setOperatorProfile(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPlayer, focusedMatch]);

  // A new map has its own utility vocabulary and round count - drop the
  // filters that only made sense on the previous one.
  useEffect(() => {
    setAbilities([]);
    setSelectedAbility("all");
    setRoundRange(null);
    setSelectedPlayer("all");
  }, [mapId]);

  // Round replay data. Kept until the next round arrives (no flicker), and
  // cleared on failure so playback can fall back to the round stepper.
  useEffect(() => {
    let cancelled = false;
    getTimeline(mapId, currentRound, focusedMatch?.match_id)
      .then((tl) => {
        if (!cancelled) setTimeline(tl);
      })
      .catch((err) => {
        console.warn(`No timeline for ${mapId} round ${currentRound}`, err);
        if (!cancelled) setTimeline(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mapId, currentRound, focusedMatch]);

  // Model curve for the scrubber ribbon: one request per scoped map/match,
  // not per round - the curve only changes when the scope does.
  useEffect(() => {
    let cancelled = false;
    getMLGame({ map_id: mapId, match_id: focusedMatch?.match_id })
      .then((g) => {
        if (!cancelled) setMlGame(g);
      })
      .catch((err) => {
        console.warn(`No model curve for ${mapId}`, err);
        if (!cancelled) setMlGame(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mapId, focusedMatch]);

  // P(attacker) through the current round's events - only worth asking for
  // when the round actually has telemetry to walk.
  useEffect(() => {
    if (!timeline) {
      setMlRibbon(null);
      return;
    }
    let cancelled = false;
    getMLRibbon({
      map_id: mapId,
      round_number: currentRound,
      match_id: focusedMatch?.match_id,
    })
      .then((r) => {
        if (!cancelled) setMlRibbon(r);
      })
      .catch(() => {
        if (!cancelled) setMlRibbon(null);
      });
    return () => {
      cancelled = true;
    };
  }, [timeline, mapId, currentRound, focusedMatch]);

  // Round stepper for maps without a timeline; with one, the map itself
  // calls onRoundEnd when the round's playback finishes.
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (isPlaying && !timeline) {
      interval = setInterval(() => {
        setCurrentRound((prev) => (prev >= totalRounds ? 1 : prev + 1));
      }, 1500);
    }
    return () => clearInterval(interval);
  }, [isPlaying, totalRounds, timeline]);

  // Points after the ability filter. The API now filters server-side (the
  // ability dropdown is fed from `data.abilities`, which ignores that
  // filter), so this is a safety net for any cached/legacy response.
  const visiblePoints = useMemo(
    () =>
      selectedAbility === "all"
        ? heatmapPoints
        : heatmapPoints.filter((p) => p.ability === selectedAbility),
    [heatmapPoints, selectedAbility]
  );

  // Build agent markers for the Three.js scene - one marker per distinct
  // agent (a heatmap can return thousands of binned points; spawning a model
  // per point would tank the frame rate). Memoised: a fresh array every
  // render made Map3D reload every agent GLB on each state change.
  const sceneAgents = useMemo(() => {
    const seen = new Map<string, any>();
    for (const p of visiblePoints) {
      const id = p.agent;
      if (!id || seen.has(id)) continue;
      seen.set(id, {
        agentId: id,
        position: { x: p.x, y: p.y, z: p.z },
        animation: "idle" as const,
        aimVector: { x: 0, y: 1 },
      });
      if (seen.size >= 10) break;
    }
    return Array.from(seen.values());
  }, [visiblePoints]);

  const handleRoundEnd = useCallback(() => {
    setCurrentRound((prev) => (prev >= totalRounds ? 1 : prev + 1));
  }, [totalRounds]);

  // Self-Scout mode narrows the profiler picker to the C9 roster; a focused
  // match narrows it to the players who actually play in that match (the
  // match sheet's roster from getMatch) instead of the whole dataset.
  const visiblePlayers = useMemo(() => {
    let list = players;
    if (focusedMatch?.players?.length) {
      const ids = new Set(focusedMatch.players.map((p) => String(p.player_id)));
      list = players.filter((p) => ids.has(String(p.player_id)));
    }
    if (selfScout) list = list.filter((p) => p.team === SELF_SCOUT_TEAM);
    return list;
  }, [players, selfScout, focusedMatch]);

  // anti-strat team options: a focused match only offers its own two sides
  // (the dropdown used to list every team, which made picks miss the match)
  const antiStratTeams = useMemo(() => {
    if (!focusedMatch) return teams;
    return [focusedMatch.team1_name, focusedMatch.team2_name].filter(
      (t): t is string => !!t
    );
  }, [focusedMatch, teams]);

  /** map any desired anti-strat team onto the focused match's sides */
  const fitAntiTeam = useCallback(
    (want: string) => {
      if (!focusedMatch) return want;
      if (want === focusedMatch.team1_name || want === focusedMatch.team2_name)
        return want;
      return focusedMatch.team1_name ?? focusedMatch.team2_name ?? "all";
    },
    [focusedMatch]
  );

  const handleSelfScout = useCallback(() => {
    const next = !selfScout;
    setSelfScout(next);
    setAntiTeam(fitAntiTeam(next ? SELF_SCOUT_TEAM : "all"));
    if (next) {
      setAntiOpen(true);
      // keep the current player only if they are on the scout team
      setSelectedPlayer((p) =>
        players.some((x) => x.player_id === p && x.team === SELF_SCOUT_TEAM)
          ? p
          : "all"
      );
    } else {
      setSelectedPlayer("all");
    }
  }, [selfScout, players, fitAntiTeam]);

  // --- coach playbook ------------------------------------------------------
  const playbookState: PlaybookState = useMemo(
    () => ({
      mapId,
      agent: selectedAgent,
      side: selectedSide,
      ability: selectedAbility,
      player: selectedPlayer,
      roundFrom: roundRange?.from ?? 1,
      roundTo: roundRange?.to ?? totalRounds,
      antiTeam,
      selfScout,
    }),
    [
      mapId,
      selectedAgent,
      selectedSide,
      selectedAbility,
      selectedPlayer,
      roundRange,
      totalRounds,
      antiTeam,
      selfScout,
    ]
  );

  const handlePlaybookLoad = useCallback(
    (s: PlaybookState) => {
      const applyRest = () => {
        setSelectedAgent(s.agent);
        setSelectedSide(s.side);
        setSelectedAbility(s.ability);
        setSelectedPlayer(s.player);
        setRoundRange(
          s.roundFrom !== 1 || s.roundTo !== totalRounds
            ? { from: s.roundFrom, to: s.roundTo }
            : null
        );
        setAntiTeam(fitAntiTeam(s.antiTeam));
        setSelfScout(s.selfScout);
        if (s.antiTeam !== "all") setAntiOpen(true);
      };
      if (s.mapId !== mapId) {
        // the map-change effect clears ability/round/player filters a tick
        // later, so re-apply the rest of the snapshot after it has run
        setMapId(s.mapId);
        requestAnimationFrame(applyRest);
      } else {
        applyRest();
      }
    },
    [mapId, totalRounds, fitAntiTeam]
  );

  const handleProgress = useCallback((frac: number) => {
    setProgress(frac);
  }, []);

  // career page tracks the player picker (and closes when it's cleared)
  useEffect(() => {
    if (selectedPlayer === "all") setCareerOpen(false);
  }, [selectedPlayer]);

  // spacebar drives the same play/pause toggle the timeline button uses.
  // Text fields, links and any dialog keep their native space behaviour;
  // the map blurs the focused control on grab (Map3D) so the shortcut comes
  // back the moment the viewer is driving the scene.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || e.metaKey || e.ctrlKey || e.altKey)
        return;
      if (document.querySelector("dialog[open]")) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        t.closest(
          "input, textarea, select, button, a, [contenteditable='true'], dialog"
        )
      )
        return;
      e.preventDefault();
      setIsPlaying((p) => !p);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // analytics scoping: a focused match pins everything to it; otherwise the
  // on-screen map is the scope (whole-dataset momentum is rarely useful)
  const analyticsScope = useMemo(
    () =>
      focusedMatch
        ? { match_id: focusedMatch.match_id }
        : { map_id: mapId.toLowerCase() },
    [focusedMatch, mapId]
  );

  // H2H tab preselects the focused match's pairing
  const defaultPair = useMemo<[string, string] | null>(() => {
    if (!focusedMatch?.team1_name || !focusedMatch?.team2_name) return null;
    return [focusedMatch.team1_name, focusedMatch.team2_name];
  }, [focusedMatch]);

  return (
    <div className="relative w-full h-screen bg-gray-950 text-gray-200 overflow-hidden">
      {booting && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/90 z-50"
          role="status"
          aria-live="polite"
        >
          <span className="ws-loading-ring" aria-hidden="true" />
          <span className="ws-loading-text">Loading match…</span>
        </div>
      )}

      <Map3D
        mapId={mapId}
        agents={sceneAgents}
        heatmapPoints={visiblePoints}
        selectedAgentId={selectedAgent === "all" ? undefined : selectedAgent}
        timeline={timeline}
        roundNumber={currentRound}
        playing={isPlaying}
        onRoundEnd={handleRoundEnd}
        onProgress={handleProgress}
        seek={seekReq}
        speed={speed}
      />

      <TopSearch
        onSelectMatch={handleSelectMatch}
        focused={focusedMatch}
        onClearFocus={handleClearFocus}
      />

      <FilterBar
        maps={[DEFAULT_MAP, "Haven", "Bind", "Split", "Icebox", "Lotus", "Sunset", "Pearl", "Abyss", "Breeze", "Fracture", "Corrode"]}
        agents={agents.map((a) => ({ id: a.agent_id, name: a.name }))}
        players={visiblePlayers.map((p) => ({ id: p.player_id, name: p.name || p.player_id }))}
        abilities={abilities}
        totalRounds={totalRounds}
        onMapChange={(m) => {
          // leaving the focused match's own map drops the match focus:
          // heat/rounds would no longer describe the searched match
          setFocusedMatch(null);
          setMapId(m);
        }}
        onAgentChange={setSelectedAgent}
        onSideChange={setSelectedSide}
        onPlayerChange={setSelectedPlayer}
        onAbilityChange={setSelectedAbility}
        onRoundRangeChange={(from, to) => setRoundRange({ from, to })}
        antiStratOpen={antiOpen}
        onAntiStratToggle={() => setAntiOpen((v) => !v)}
        playbookOpen={playbookOpen}
        onPlaybookToggle={() => setPlaybookOpen((v) => !v)}
        selfScout={selfScout}
        onSelfScoutToggle={handleSelfScout}
        analyticsOpen={analyticsOpen}
        onAnalyticsToggle={() => setAnalyticsOpen((v) => !v)}
        modelOpen={modelOpen}
        onModelToggle={() => setModelOpen((v) => !v)}
        careerOpen={careerOpen}
        onCareerToggle={() => setCareerOpen((v) => !v)}
        exportSlot={
          <ExportMenu
            open={exportOpen}
            onToggle={() => setExportOpen((v) => !v)}
            onClose={() => setExportOpen(false)}
            heatmapPoints={visiblePoints}
            matches={matches}
            evidence={evidence}
            focused={focusedMatch}
            mapId={mapId}
            scopeMatchCount={selectedMatchIds?.length}
          />
        }
        matchesOpen={matchesOpen}
        onMatchesToggle={() => setMatchesOpen((v) => !v)}
        scopedMatchCount={selectedMatchIds?.length}
        selectedMap={mapId}
        selectedAgent={selectedAgent}
        selectedSide={selectedSide}
        selectedPlayer={selectedPlayer}
        selectedAbility={selectedAbility}
        roundFrom={roundRange?.from ?? 1}
        roundTo={roundRange?.to ?? totalRounds}
      />

      <Timeline
        currentRound={currentRound}
        totalRounds={totalRounds}
        onRoundChange={setCurrentRound}
        onPlayToggle={() => setIsPlaying((p) => !p)}
        isPlaying={isPlaying}
        progress={timeline ? progress : 0}
        durationS={timeline?.duration_s ?? 0}
        hasReplay={!!timeline}
        playheadS={timeline ? playheadS : 0}
        onSeek={handleSeek}
        speed={speed}
        onSpeedChange={setSpeed}
        modelCurve={mlGame}
        ribbon={mlRibbon}
      />

      <EvidencePanel evidence={evidence} />

      <AntiStratPanel
        open={antiOpen}
        onClose={() => setAntiOpen(false)}
        team={antiTeam}
        teams={antiStratTeams}
        scoped={!!focusedMatch}
        onTeamChange={setAntiTeam}
        findings={antiStrat?.findings ?? []}
        loading={antiLoading}
      />

      <PlaybookPanel
        open={playbookOpen}
        onClose={() => setPlaybookOpen(false)}
        currentState={playbookState}
        onLoad={handlePlaybookLoad}
      />

      <MatchPanel
        open={matchesOpen}
        onClose={() => setMatchesOpen(false)}
        matches={matches}
        tournaments={tournaments}
        loading={matchListLoading}
        query={matchQuery}
        onQueryChange={setMatchQuery}
        tournament={tournament}
        onTournamentChange={handleTournamentChange}
        selectedIds={selectedMatchIds}
        onToggleMatch={handleToggleMatch}
        onSelectShown={handleSelectShown}
        onResetAll={handleResetMatches}
      />

      {operatorProfile && <OperatorPanel profile={operatorProfile} />}

      <AnalyticsPanel
        open={analyticsOpen}
        onClose={() => setAnalyticsOpen(false)}
        tab={analyticsTab}
        onTabChange={setAnalyticsTab}
        scope={analyticsScope}
        teams={teams}
        tournament={focusedMatch?.tournament ?? null}
        tournaments={tournaments}
        defaultPair={defaultPair}
      />

      <CareerPanel
        open={careerOpen}
        onClose={() => setCareerOpen(false)}
        playerId={selectedPlayer}
      />

      <MLPanel
        open={modelOpen}
        onClose={() => setModelOpen(false)}
        scope={{
          map_id: mapId,
          round_number: currentRound,
          match_id: focusedMatch?.match_id,
        }}
      />

      <ToastHost />
    </div>
  );
};

export default Dashboard;
