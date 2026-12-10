import React, { useState, useEffect, useCallback, useMemo } from "react";
import Map3D from "@/components/Map3D";
import FilterBar from "@/components/FilterBar";
import EvidencePanel from "@/components/EvidencePanel";
import OperatorPanel from "@/components/OperatorPanel";
import Timeline from "@/components/Timeline";
import AntiStratPanel from "@/components/AntiStratPanel";
import PlaybookPanel from "@/components/PlaybookPanel";
import MatchPanel from "@/components/MatchPanel";
import {
  getHeatmap,
  getEvidence,
  getAgents,
  getOperatorProfile,
  getPlayers,
  getTimeline,
  getAntiStrat,
  getMatches,
  getTournaments,
  getTeams,
  AntiStratOut,
  HeatmapPoint,
  Match,
  PlayerBrief,
  PlaybookState,
  RoundTimeline,
  TournamentBrief,
} from "@/lib/api";

const DEFAULT_MAP = "Ascent";
/** Self-Scout mode analyses this team (the hackathon's own org) */
const SELF_SCOUT_TEAM = "Cloud9";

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
      console.error("Failed to fetch heatmap", err);
    } finally {
      setLoading(false);
      setBooting(false);
    }
  }, [
    mapId,
    selectedAgent,
    selectedSide,
    selectedAbility,
    roundRange,
    selectedMatchIds,
  ]);

  const fetchEvidence = useCallback(async () => {
    try {
      const data = await getEvidence();
      setEvidence(data);
    } catch (err) {
      console.error("Failed to fetch evidence", err);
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
            limit: 200,
          });
          setMatches(data);
        } catch (err) {
          console.warn("Failed to fetch match list", err);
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
    getMatches({ tournament: t, limit: 200 })
      .then((ms) => setSelectedMatchIds(ms.map((m) => m.match_id)))
      .catch((err) => console.warn("Failed to scope tournament", err));
  }, []);

  /** unchecking from "all matches" builds the set from what's on screen */
  const handleToggleMatch = useCallback(
    (id: number) => {
      setSelectedMatchIds((prev) => {
        const base = prev ?? matches.map((m) => m.match_id);
        return base.includes(id)
          ? base.filter((x) => x !== id)
          : [...base, id];
      });
    },
    [matches]
  );

  const handleSelectShown = useCallback(
    () => setSelectedMatchIds(matches.map((m) => m.match_id)),
    [matches]
  );

  const handleResetMatches = useCallback(() => {
    setTournament("all");
    setSelectedMatchIds(null);
  }, []);

  useEffect(() => {
    fetchHeatmap();
    fetchEvidence();
    fetchAgents();
    getPlayers()
      .then(setPlayers)
      .catch((err) => console.warn("Failed to load players", err));
    getTeams()
      .then(setTeams)
      .catch((err) => console.warn("Failed to load teams", err));
    getTournaments()
      .then(setTournaments)
      .catch((err) => console.warn("Failed to load tournaments", err));
  }, [fetchHeatmap, fetchEvidence, fetchAgents]);

  // Anti-strat: refetch whenever the panel opens or the team changes.
  useEffect(() => {
    if (!antiOpen) return;
    let cancelled = false;
    setAntiLoading(true);
    getAntiStrat(antiTeam === "all" ? undefined : antiTeam)
      .then((d) => {
        if (!cancelled) setAntiStrat(d);
      })
      .catch((err) => {
        console.warn("Anti-strat failed", err);
        if (!cancelled) setAntiStrat(null);
      })
      .finally(() => {
        if (!cancelled) setAntiLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [antiOpen, antiTeam]);

  // Operator profiler: pick a player in the filter bar to open their profile.
  useEffect(() => {
    if (selectedPlayer === "all") {
      setOperatorProfile(null);
      return;
    }
    let cancelled = false;
    getOperatorProfile(selectedPlayer)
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
  }, [selectedPlayer]);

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
    getTimeline(mapId, currentRound)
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
  }, [mapId, currentRound]);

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

  // Self-Scout mode narrows the profiler picker to the C9 roster.
  const visiblePlayers = useMemo(
    () =>
      selfScout
        ? players.filter((p) => p.team === SELF_SCOUT_TEAM)
        : players,
    [players, selfScout]
  );

  const handleSelfScout = useCallback(() => {
    const next = !selfScout;
    setSelfScout(next);
    setAntiTeam(next ? SELF_SCOUT_TEAM : "all");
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
  }, [selfScout, players]);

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
        setAntiTeam(s.antiTeam);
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
    [mapId, totalRounds]
  );

  const handleProgress = useCallback((frac: number) => {
    setProgress(frac);
  }, []);

  return (
    <div className="relative w-full h-screen bg-gray-950 text-gray-200 overflow-hidden">
      {booting && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/90 z-50">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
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

      <FilterBar
        maps={[DEFAULT_MAP, "Haven", "Bind", "Split", "Icebox", "Lotus", "Sunset", "Pearl", "Abyss", "Breeze", "Fracture", "Corrode"]}
        agents={agents.map((a) => ({ id: a.agent_id, name: a.name }))}
        players={visiblePlayers.map((p) => ({ id: p.player_id, name: p.name || p.player_id }))}
        abilities={abilities}
        totalRounds={totalRounds}
        onMapChange={setMapId}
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
      />

      <EvidencePanel evidence={evidence} />

      <AntiStratPanel
        open={antiOpen}
        onClose={() => setAntiOpen(false)}
        team={antiTeam}
        teams={teams}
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
    </div>
  );
};

export default Dashboard;
