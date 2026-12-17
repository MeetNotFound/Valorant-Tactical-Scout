import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AgentCompOut,
  AnalyticsScope,
  CompareOut,
  EconomyOut,
  MomentumOut,
  OpeningDuelsOut,
  PostPlantOut,
  SandboxOutcome,
  StandingsOut,
  getComps,
  getCompare,
  getEconomy,
  getMomentum,
  getOpening,
  getPostPlant,
  getSandbox,
  getStandings,
} from "@/lib/api";
import { Skeleton, SkeletonRows, SkeletonStats } from "./Skeleton";
import { toast } from "./Toast";

interface AnalyticsPanelProps {
  open: boolean;
  onClose: () => void;
  /** active analytics tab - lifted so a shareable URL can deep-link to it */
  tab: Tab;
  onTabChange: (t: Tab) => void;
  /** current scoping: focused match id and/or the on-screen map */
  scope: AnalyticsScope;
  /** every team name (compare selectors) */
  teams: string[];
  /** tournament preselected when a match is focused */
  tournament?: string | null;
  /** tournament dropdown rows for the standings tab */
  tournaments: { tournament: string; match_count: number }[];
  /** pairing to preselect on the H2H tab (focused match's teams) */
  defaultPair?: [string, string] | null;
}

/** exported so Dashboard can own the active tab and mirror it into the URL */
export type Tab =
  | "momentum"
  | "duels"
  | "economy"
  | "comps"
  | "standings"
  | "compare"
  | "sandbox";

const TAB_IDS: Tab[] = [
  "momentum",
  "duels",
  "economy",
  "comps",
  "standings",
  "compare",
  "sandbox",
];

/** narrow a value read out of the query string; unknown ids fall back */
export function parseTab(v?: string | null): Tab {
  return TAB_IDS.includes(v as Tab) ? (v as Tab) : "momentum";
}

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "momentum", label: "Momentum", icon: "📈" },
  { id: "duels", label: "Duels", icon: "🎯" },
  { id: "economy", label: "Economy", icon: "💰" },
  { id: "comps", label: "Comps", icon: "🧬" },
  { id: "standings", label: "Standings", icon: "🏆" },
  { id: "compare", label: "H2H", icon: "⚔️" },
  { id: "sandbox", label: "Sandbox", icon: "🔮" },
];

const pct = (v?: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

const Stat: React.FC<{ label: string; value: string; hint?: string }> = ({
  label,
  value,
  hint,
}) => (
  <div className="rounded-lg bg-black/40 border border-gray-800 px-2.5 py-2">
    <div className="text-[10px] uppercase tracking-wider text-gray-500">
      {label}
    </div>
    <div className="text-lg font-semibold text-gray-100 leading-tight">
      {value}
    </div>
    {hint && <div className="text-[10px] text-gray-500">{hint}</div>}
  </div>
);

const Bar: React.FC<{
  label: string;
  right: string;
  frac: number;
  color: string;
}> = ({ label, right, frac, color }) => (
  <div className="flex items-center gap-2 text-xs">
    <span className="w-24 shrink-0 truncate text-gray-400" title={label}>
      {label}
    </span>
    <div className="flex-1 h-2.5 bg-gray-800 rounded overflow-hidden">
      <div
        className={`h-full ${color}`}
        style={{ width: `${Math.max(2, Math.min(100, frac * 100))}%` }}
      />
    </div>
    <span className="w-14 shrink-0 text-right font-mono text-gray-300">
      {right}
    </span>
  </div>
);

/** scope key so refetches only happen when the actual filters change */
const scopeKey = (s: AnalyticsScope) =>
  `${s.match_id ?? ""}|${s.map_id ?? ""}|${s.team ?? ""}|${s.tournament ?? ""}`;

// ---------------------------------------------------------------------------
// Momentum chart (hand-rolled SVG - no chart library in this project)
// ---------------------------------------------------------------------------

const MomentumChart: React.FC<{ data: MomentumOut }> = ({ data }) => {
  const pts = data.points;
  const svg = useMemo(() => {
    const W = 396;
    const H = 168;
    const padL = 6;
    const padR = 6;
    const padT = 8;
    const padB = 22;
    const n = pts.length;
    if (n < 2) return null;
    const maxWins = Math.max(
      1,
      ...pts.map((p) => Math.max(p.team1_wins, p.team2_wins))
    );
    const x = (i: number) => padL + (i / (n - 1)) * (W - padL - padR);
    const yWins = (v: number) =>
      padT + (1 - v / maxWins) * (H - padT - padB);
    const yMom = (v: number) => padT + (1 - v) * (H - padT - padB);

    const line = (get: (p: (typeof pts)[0]) => number, y: (v: number) => number) =>
      pts
        .map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(get(p)).toFixed(1)}`)
        .join(" ");

    // momentum as a filled area (only where defined)
    const momSeg: string[] = [];
    let run: string[] = [];
    pts.forEach((p, i) => {
      if (p.momentum == null) {
        if (run.length > 1) momSeg.push(run.join(" "));
        run = [];
      } else {
        run.push(
          `${run.length === 0 ? "M" : "L"}${x(i).toFixed(1)},${yMom(p.momentum).toFixed(1)}`
        );
      }
    });
    if (run.length > 1) momSeg.push(run.join(" "));

    // winner tick strip along the bottom
    const ticks = pts.map((p, i) => {
      if (!p.winner_team_id) return null;
      const won1 =
        data.team1_id != null && p.winner_team_id === data.team1_id;
      const side = data.team1_id == null ? p.win_type : null;
      const color = data.team1_id != null
        ? won1 ? "#38BDF8" : "#FB7185"
        : side === "bombDefused" || side === "bombExploded"
          ? "#f59e0b"
          : "#64748b";
      return (
        <rect
          key={i}
          x={x(i) - Math.max(0.6, 300 / n / 2)}
          y={H - padB + 4}
          width={Math.max(1.2, 300 / n)}
          height={5}
          rx={1}
          fill={color}
          opacity={0.9}
        />
      );
    });

    return (
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto"
        role="img"
        aria-label="Round win momentum"
      >
        {/* horizontal grid */}
        {[0, 0.5, 1].map((g) => (
          <line
            key={g}
            x1={padL}
            x2={W - padR}
            y1={yWins(maxWins * g)}
            y2={yWins(maxWins * g)}
            stroke="#343447"
            strokeDasharray="3 4"
            strokeWidth={0.7}
          />
        ))}
        {/* momentum area (0..1) */}
        {momSeg.map((d, i) => (
          <path
            key={`m${i}`}
            d={`${d} L${x(n - 1)},${H - padB} L${padL},${H - padB} Z`}
            fill="#f59e0b"
            opacity={0.14}
          />
        ))}
        {momSeg.map((d, i) => (
          <path
            key={`ml${i}`}
            d={d}
            fill="none"
            stroke="#f59e0b"
            strokeWidth={1.4}
            opacity={0.85}
          />
        ))}
        {/* cumulative round wins */}
        <path
          d={line((p) => p.team1_wins, yWins)}
          fill="none"
          stroke="#38BDF8"
          strokeWidth={2}
        />
        <path
          d={line((p) => p.team2_wins, yWins)}
          fill="none"
          stroke="#FB7185"
          strokeWidth={2}
        />
        {/* last-point dots */}
        <circle
          cx={x(n - 1)}
          cy={yWins(pts[n - 1].team1_wins)}
          r={3}
          fill="#38BDF8"
        />
        <circle
          cx={x(n - 1)}
          cy={yWins(pts[n - 1].team2_wins)}
          r={3}
          fill="#FB7185"
        />
        {ticks}
        <text x={padL} y={H - 4} fill="#9292A8" fontSize={8}>
          round 1
        </text>
        <text
          x={W - padR}
          y={H - 4}
          fill="#9292A8"
          fontSize={8}
          textAnchor="end"
        >
          round {pts[n - 1].round_number} (cumulative wins)
        </text>
      </svg>
    );
  }, [pts, data.team1_id]);

  if (!svg) {
    return (
      <div className="text-xs text-gray-500 py-4">
        Not enough rounds in scope for a momentum curve.
      </div>
    );
  }
  return <div>{svg}</div>;
};

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

const AnalyticsPanel: React.FC<AnalyticsPanelProps> = ({
  open,
  onClose,
  tab,
  onTabChange,
  scope,
  teams,
  tournament,
  tournaments,
  defaultPair,
}) => {
  const [momentum, setMomentum] = useState<MomentumOut | null>(null);
  const [opening, setOpening] = useState<OpeningDuelsOut | null>(null);
  const [postPlant, setPostPlant] = useState<PostPlantOut | null>(null);
  const [economy, setEconomy] = useState<EconomyOut | null>(null);
  const [comps, setComps] = useState<AgentCompOut | null>(null);
  const [standings, setStandings] = useState<StandingsOut | null>(null);
  const [compare, setCompare] = useState<CompareOut | null>(null);
  const [sandbox, setSandbox] = useState<SandboxOutcome | null>(null);

  const [loading, setLoading] = useState(false);
  const [compsMinGames, setCompsMinGames] = useState(3);
  const [standTournament, setStandTournament] = useState("all");
  const [teamA, setTeamA] = useState("");
  const [teamB, setTeamB] = useState("");
  const [sbSide, setSbSide] = useState("attack");
  const [sbMyTier, setSbMyTier] = useState("full");
  const [sbOppTier, setSbOppTier] = useState("eco");

  const key = scopeKey(scope);
  /** once the user touches the H2H selects, stop auto-filling them */
  const pairTouched = useRef(false);

  // standings tournament follows the match focus when there is one
  useEffect(() => {
    if (tournament) setStandTournament(tournament);
  }, [tournament]);

  // H2H preselects the focused match's pairing until the user overrides it
  useEffect(() => {
    if (defaultPair && !pairTouched.current) {
      setTeamA(defaultPair[0]);
      setTeamB(defaultPair[1]);
    }
  }, [defaultPair]);

  /**
   * Standings row -> H2H. Pin the clicked team as side A and jump to the
   * compare tab; `load` keys off teamA/teamB/tab, so the fetch follows.
   * pairTouched is set first so the defaultPair effect above cannot overwrite
   * the pick on the next render.
   */
  const gotoH2h = (teamName?: string | null) => {
    if (!teamName) return;
    pairTouched.current = true;
    // keep an opponent the user already chose, otherwise fall back to the
    // focused match's other team, then to the next team in the table
    const other =
      (teamB && teamB !== teamName ? teamB : undefined) ??
      defaultPair?.find((t) => t !== teamName) ??
      standings?.rows.find((r) => r.team_name && r.team_name !== teamName)
        ?.team_name ??
      "";
    setTeamA(teamName);
    setTeamB(other);
    onTabChange("compare");
  };

  const load = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    try {
      if (tab === "momentum") {
        setMomentum(await getMomentum({ ...scope, window: 5, limit: 400 }));
      } else if (tab === "duels") {
        const [o, p] = await Promise.all([
          getOpening(scope),
          getPostPlant(scope),
        ]);
        setOpening(o);
        setPostPlant(p);
      } else if (tab === "economy") {
        setEconomy(await getEconomy(scope));
      } else if (tab === "comps") {
        // a focused match only has 1-2 games per side - drop the min-games
        // floor so its compositions still appear
        setComps(
          await getComps({
            map_id: scope.map_id,
            match_id: scope.match_id,
            min_games: scope.match_id != null ? 1 : compsMinGames,
            limit: 15,
          })
        );
      } else if (tab === "standings") {
        setStandings(
          await getStandings({
            tournament:
              standTournament !== "all" ? standTournament : undefined,
          })
        );
      } else if (tab === "compare") {
        if (teamA && teamB && teamA !== teamB) {
          setCompare(await getCompare(teamA, teamB));
        } else {
          setCompare(null);
        }
      } else if (tab === "sandbox") {
        setSandbox(
          await getSandbox({
            side: sbSide,
            my_tier: sbMyTier,
            opp_tier: sbOppTier,
            map_id: scope.map_id,
            match_id: scope.match_id,
          })
        );
      }
    } catch (err) {
      toast.fromError(`Failed to load ${tab}`, err);
    } finally {
      setLoading(false);
    }
    // `key` summarises the scope object
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, key, compsMinGames, standTournament, teamA, teamB, sbSide, sbMyTier, sbOppTier]);

  useEffect(() => {
    load();
  }, [load]);

  if (!open) return null;

  const renderBody = () => {
    if (loading && tab === "momentum" && !momentum)
      return <SkeletonRows rows={6} />;
    if (loading && tab === "duels" && !opening) return <SkeletonStats items={8} />;
    if (loading && tab === "economy" && !economy) return <SkeletonStats items={6} />;
    if (loading && tab === "comps" && !comps) return <SkeletonRows rows={5} />;
    if (loading && tab === "standings" && !standings)
      return <SkeletonRows rows={8} />;
    if (loading && tab === "compare" && teamA && teamB && !compare)
      return <SkeletonRows rows={4} />;
    if (loading && tab === "sandbox" && !sandbox)
      return <SkeletonStats items={6} />;

    switch (tab) {
      case "momentum":
        if (!momentum)
          return <div className="text-xs text-gray-500">No data in scope.</div>;
        return (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-blue-300 font-medium">
                {momentum.team1_name || "Attack"}{" "}
                <span className="font-mono">{momentum.points.length ? momentum.points[momentum.points.length - 1].team1_wins : 0}</span>
              </span>
              <span className="text-gray-500">
                {momentum.team1_id == null ? "side momentum" : `last ${momentum.window} rounds`}
              </span>
              <span className="text-rose-300 font-medium">
                <span className="font-mono">{momentum.points.length ? momentum.points[momentum.points.length - 1].team2_wins : 0}</span>{" "}
                {momentum.team2_name || "Defend"}
              </span>
            </div>
            <MomentumChart data={momentum} />
            <div className="flex flex-wrap gap-3 text-[10px] text-gray-500">
              <span>
                <span className="inline-block w-2.5 h-0.5 align-middle bg-blue-500 mr-1" />
                team1 cumulative
              </span>
              <span>
                <span className="inline-block w-2.5 h-0.5 align-middle bg-rose-500 mr-1" />
                team2 cumulative
              </span>
              <span>
                <span className="inline-block w-2.5 h-0.5 align-middle bg-amber-500 mr-1" />
                rolling win share ({momentum.window})
              </span>
            </div>
            {momentum.points.length > 0 && (
              <div className="text-[10px] text-gray-600">
                Last round: #{momentum.points[momentum.points.length - 1].round_number}
                {momentum.points[momentum.points.length - 1].win_type
                  ? ` · ${momentum.points[momentum.points.length - 1].win_type}`
                  : ""}
              </div>
            )}
          </div>
        );

      case "duels": {
        if (!opening || !postPlant)
          return <div className="text-xs text-gray-500">No data in scope.</div>;
        return (
          <div className="space-y-3">
            <div className="text-[10px] uppercase tracking-wider text-teal-400 font-bold">
              Opening duels (first blood)
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Stat
                label="First bloods"
                value={String(opening.rounds_with_first_blood)}
                hint="rounds with an opening kill"
              />
              <Stat
                label="Conversion"
                value={pct(opening.conversion_rate)}
                hint="opener wins the round"
              />
              <Stat
                label="FB rate"
                value={
                  opening.team1_first_blood_rate != null
                    ? `${Math.round(opening.team1_first_blood_rate * 100)}%`
                    : "—"
                }
                hint="team1 share of first bloods"
              />
            </div>
            {opening.attack_fb_rounds > 0 && (
              <div className="grid grid-cols-2 gap-2">
                <Stat
                  label="Attack got FB"
                  value={`${opening.attack_fb_won}/${opening.attack_fb_rounds}`}
                  hint={`held ${pct(
                    opening.attack_fb_won / Math.max(1, opening.attack_fb_rounds)
                  )}`}
                />
                <Stat
                  label="Defend got FB"
                  value={`${opening.defend_fb_won}/${opening.defend_fb_rounds}`}
                  hint={`held ${pct(
                    opening.defend_fb_won / Math.max(1, opening.defend_fb_rounds)
                  )}`}
                />
              </div>
            )}
            {opening.by_weapon.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                  Opening weapons
                </div>
                {opening.by_weapon.slice(0, 6).map((w) => (
                  <Bar
                    key={w.weapon}
                    label={w.weapon}
                    right={`${w.count} · ${pct(w.win_rate)}`}
                    frac={w.count / (opening.by_weapon[0]?.count || 1)}
                    color="bg-teal-600"
                  />
                ))}
              </div>
            )}
            {opening.top_openers.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                  Best openers
                </div>
                {opening.top_openers.slice(0, 5).map((o) => (
                  <div
                    key={o.player_id}
                    className="flex items-center justify-between text-xs py-0.5 border-b border-gray-800/70"
                  >
                    <span className="truncate text-gray-300">
                      {o.name || o.player_id}
                    </span>
                    <span className="font-mono text-gray-400 shrink-0 ml-2">
                      {o.first_bloods} FB · {pct(o.conversion)} conv
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-1 text-[10px] uppercase tracking-wider text-amber-400 font-bold">
              Post-plant (spike conversion)
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Stat
                label="Plant rate"
                value={pct(postPlant.plant_rate)}
                hint={`${postPlant.rounds_planted}/${postPlant.total_rounds} rounds`}
              />
              <Stat
                label="Hold rate"
                value={pct(postPlant.post_plant_win_rate)}
                hint="planter's team wins"
              />
              <Stat
                label="Defuses"
                value={`${postPlant.defuses}`}
                hint={pct(postPlant.defuse_rate) + " of plants"}
              />
            </div>
            {postPlant.by_win_type.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                  How rounds end
                </div>
                {postPlant.by_win_type.map((w) => (
                  <Bar
                    key={w.win_type}
                    label={w.win_type}
                    right={String(w.count)}
                    frac={
                      w.count / (postPlant.by_win_type[0]?.count || 1)
                    }
                    color="bg-amber-600"
                  />
                ))}
              </div>
            )}
            {postPlant.by_team.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                  Best post-plant holds
                </div>
                {postPlant.by_team.slice(0, 6).map((t) => (
                  <Bar
                    key={t.team_id}
                    label={t.name || t.team_id}
                    right={`${t.held}/${t.planted} · ${pct(t.hold_rate)}`}
                    frac={t.hold_rate ?? 0}
                    color="bg-emerald-600"
                  />
                ))}
              </div>
            )}
          </div>
        );
      }

      case "economy":
        if (!economy)
          return <div className="text-xs text-gray-500">No data in scope.</div>;
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Stat
                label="Attack win"
                value={pct(economy.attack_win_rate)}
              />
              <Stat
                label="Defend win"
                value={pct(economy.defend_win_rate)}
              />
              <Stat
                label="Eco upsets"
                value={String(economy.eco_upsets)}
                hint="eco beat full buy"
              />
            </div>
            <div className="space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                Buy tiers (per side, per round)
              </div>
              {economy.tiers.map((t) => (
                <Bar
                  key={t.tier}
                  label={`${t.tier} buy`}
                  right={`${pct(t.win_rate)} · ${t.rounds}`}
                  frac={t.win_rate ?? 0}
                  color={
                    t.tier === "full"
                      ? "bg-emerald-600"
                      : t.tier === "force"
                        ? "bg-amber-600"
                        : "bg-rose-700"
                  }
                />
              ))}
            </div>
            <div className="space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                Win rate by loadout gap
              </div>
              {economy.advantage_buckets.map((b) => (
                <Bar
                  key={b.bucket}
                  label={b.bucket}
                  right={`${pct(b.win_rate)} · ${b.rounds}`}
                  frac={b.win_rate ?? 0}
                  color="bg-sky-600"
                />
              ))}
            </div>
            <div className="text-[10px] text-gray-600">
              Full buy ≈ 17k+ team loadout, force ≈ 7k+, eco below that.{" "}
              {economy.full_buy_rounds} full-buy side-rounds in scope.
            </div>
          </div>
        );

      case "comps":
        if (!comps)
          return <div className="text-xs text-gray-500">No data in scope.</div>;
        return (
          <div className="space-y-3">
            {scope.match_id != null ? (
              <div className="text-[10px] text-gray-600">
                Compositions played in the focused match (both sides, every
                game of the series).
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-gray-400">
                <span>Min games:</span>
                <input
                  type="range"
                  min={1}
                  max={20}
                  value={compsMinGames}
                  onChange={(e) => setCompsMinGames(parseInt(e.target.value, 10))}
                  className="flex-1 accent-blue-500"
                />
                <span className="font-mono w-5 text-right">{compsMinGames}</span>
              </div>
            )}
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                Compositions
              </div>
              {comps.comps.length === 0 && (
                <div className="text-xs text-gray-500">
                  No comp reached {compsMinGames} games in scope.
                </div>
              )}
              {comps.comps.map((c, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-gray-800 bg-black/40 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex flex-wrap gap-1">
                      {c.agents.map((a) => (
                        <span
                          key={a}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 text-gray-300 capitalize"
                        >
                          {a}
                        </span>
                      ))}
                    </div>
                    <span
                      className={`text-sm font-mono shrink-0 ${
                        (c.win_rate ?? 0) >= 0.55
                          ? "text-emerald-400"
                          : (c.win_rate ?? 0) < 0.45
                            ? "text-rose-400"
                            : "text-gray-300"
                      }`}
                    >
                      {pct(c.win_rate)}
                    </span>
                  </div>
                  <div className="text-[10px] text-gray-500">
                    {c.games} games · {c.wins} wins
                    {c.maps.length ? ` · ${c.maps.slice(0, 3).join(", ")}` : ""}
                  </div>
                </div>
              ))}
            </div>
            {comps.pairings.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                  Pairing synergy vs baseline
                </div>
                {comps.pairings.slice(0, 8).map((p, i) => (
                  <Bar
                    key={i}
                    label={`${p.a} + ${p.b}`}
                    right={`${pct(p.win_rate)} (${p.lift >= 0 ? "+" : ""}${Math.round(p.lift * 100)}pt)`}
                    frac={Math.max(0.05, (p.lift + 0.25) / 0.5)}
                    color={p.lift >= 0 ? "bg-emerald-600" : "bg-rose-600"}
                  />
                ))}
              </div>
            )}
          </div>
        );

      case "standings":
        if (!standings)
          return <div className="text-xs text-gray-500">No data in scope.</div>;
        return (
          <div className="space-y-2">
            <select
              value={standTournament}
              onChange={(e) => setStandTournament(e.target.value)}
              className="w-full bg-gray-800 text-white rounded px-2 py-1.5 border border-gray-600 text-sm"
            >
              <option value="all">All tournaments</option>
              {tournaments.map((t) => (
                <option key={t.tournament} value={t.tournament}>
                  {t.tournament} ({t.match_count})
                </option>
              ))}
            </select>
            {standings.rows.length === 0 && (
              <div className="text-xs text-gray-500">No finished series.</div>
            )}
            {standings.rows.length > 0 && (
              <p className="text-[10px] text-gray-500">
                Select a team to open its head-to-head.
              </p>
            )}
            {standings.rows.length > 0 && (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-gray-500 text-[10px] uppercase">
                    <th className="text-left py-1">#</th>
                    <th className="text-left">Team</th>
                    <th className="text-right">W–L</th>
                    <th className="text-right">Maps</th>
                    <th className="text-right">Rd diff</th>
                    <th className="text-right">Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.rows.slice(0, 20).map((r, i) => {
                    const inMatch =
                      !!defaultPair &&
                      (defaultPair[0] === r.team_name ||
                        defaultPair[1] === r.team_name);
                    return (
                    <tr
                      key={r.team_id}
                      onClick={() => gotoH2h(r.team_name)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          gotoH2h(r.team_name);
                        }
                      }}
                      tabIndex={0}
                      title={`Head-to-head for ${r.team_name || r.team_id}`}
                      className={`border-t border-gray-800 cursor-pointer hover:bg-gray-800/70 focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 ${
                        inMatch
                          ? "text-sky-200 bg-sky-500/10"
                          : "text-gray-300"
                      }`}
                    >
                      <td className="py-1.5 font-mono text-gray-500">{i + 1}</td>
                      <td className="truncate max-w-[130px]" title={r.team_name || ""}>
                        {r.team_name || r.team_id}
                        {inMatch && (
                          <span className="ml-1 text-[9px] text-sky-400">●</span>
                        )}
                      </td>
                      <td className="text-right font-mono">
                        {r.wins}–{r.losses}
                      </td>
                      <td className="text-right font-mono">
                        {r.maps_won}–{r.maps_lost}
                      </td>
                      <td
                        className={`text-right font-mono ${
                          r.round_diff > 0
                            ? "text-emerald-400"
                            : r.round_diff < 0
                              ? "text-rose-400"
                              : ""
                        }`}
                      >
                        {r.round_diff > 0 ? "+" : ""}
                        {r.round_diff}
                      </td>
                      <td className="text-right font-semibold text-gray-100">
                        {r.points}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <div className="text-[10px] text-gray-600">
              Points = 3 per series win. Maps/rounds from ingested games.
            </div>
          </div>
        );

      case "compare": {
        const pickCls =
          "flex-1 min-w-0 bg-gray-800 text-white rounded px-2 py-1.5 border border-gray-600 text-sm";
        return (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <select
                value={teamA}
                onChange={(e) => {
                  pairTouched.current = true;
                  setTeamA(e.target.value);
                }}
                className={pickCls}
              >
                <option value="">Team A…</option>
                {teams.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <span className="text-gray-500 text-xs">vs</span>
              <select
                value={teamB}
                onChange={(e) => {
                  pairTouched.current = true;
                  setTeamB(e.target.value);
                }}
                className={pickCls}
              >
                <option value="">Team B…</option>
                {teams.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            {!teamA || !teamB ? (
              <div className="text-xs text-gray-500">
                Pick two teams to see their head-to-head record.
              </div>
            ) : teamA === teamB ? (
              <div className="text-xs text-rose-400">Pick two different teams.</div>
            ) : !compare ? (
              <SkeletonRows rows={4} />
            ) : compare.series_played === 0 ? (
              <div className="text-xs text-gray-500">
                No meetings between{" "}
                <span className="text-gray-300">
                  {compare.team_a_name || teamA}
                </span>{" "}
                and{" "}
                <span className="text-gray-300">
                  {compare.team_b_name || teamB}
                </span>{" "}
                in the ingested data.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <Stat
                    label="Series"
                    value={`${compare.series_a_wins}–${compare.series_b_wins}`}
                    hint={`${compare.series_played} played`}
                  />
                  <Stat
                    label="Maps"
                    value={`${compare.maps_a_wins}–${compare.maps_b_wins}`}
                  />
                  <Stat
                    label="Rounds"
                    value={`${compare.rounds_a_won}–${compare.rounds_b_won}`}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Stat
                    label="First bloods"
                    value={`${compare.first_blood_a}–${compare.first_blood_b}`}
                    hint="across their meetings"
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                    Recent meetings
                  </div>
                  {compare.matches.map((m) => (
                    <div
                      key={m.match_id}
                      className="flex items-center justify-between text-xs py-1 border-b border-gray-800/70"
                    >
                      <span className="truncate text-gray-400">
                        {m.tournament || "—"}
                        {m.stage ? ` · ${m.stage}` : ""}
                      </span>
                      <span className="font-mono shrink-0 ml-2">
                        <span
                          className={
                            m.winner_a === true
                              ? "text-emerald-400"
                              : m.winner_a === false
                                ? "text-rose-400"
                                : "text-gray-400"
                          }
                        >
                          {m.score_a}
                        </span>
                        <span className="text-gray-600">–</span>
                        <span
                          className={
                            m.winner_a === false
                              ? "text-emerald-400"
                              : m.winner_a === true
                                ? "text-rose-400"
                                : "text-gray-400"
                          }
                        >
                          {m.score_b}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        );
      }

      case "sandbox": {
        const selCls =
          "bg-gray-800 text-white rounded px-2 py-1.5 border border-gray-600 text-sm flex-1";
        return (
          <div className="space-y-3">
            <div className="text-xs text-gray-400">
              “What would I do?” — historical round-win chance for a buy
              scenario, with the alternatives history favours.
              {scope.match_id != null && (
                <span className="text-sky-400">
                  {" "}
                  Sample: this match's rounds only.
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <select
                value={sbSide}
                onChange={(e) => setSbSide(e.target.value)}
                className={selCls}
              >
                <option value="attack">Attack</option>
                <option value="defend">Defend</option>
              </select>
              <select
                value={sbMyTier}
                onChange={(e) => setSbMyTier(e.target.value)}
                className={selCls}
                title="Your buy"
              >
                <option value="full">Full buy</option>
                <option value="force">Force</option>
                <option value="eco">Eco</option>
              </select>
              <select
                value={sbOppTier}
                onChange={(e) => setSbOppTier(e.target.value)}
                className={selCls}
                title="Opponent buy"
              >
                <option value="full">vs Full</option>
                <option value="force">vs Force</option>
                <option value="eco">vs Eco</option>
              </select>
            </div>
            {!sandbox ? (
              <SkeletonStats items={3} />
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <div className="relative w-24 h-24 shrink-0">
                    <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                      <circle
                        cx="50"
                        cy="50"
                        r="42"
                        fill="none"
                        stroke="#343447"
                        strokeWidth="10"
                      />
                      <circle
                        cx="50"
                        cy="50"
                        r="42"
                        fill="none"
                        stroke={
                          (sandbox.win_rate ?? 0) >= 0.5
                            ? "#22C55E"
                            : (sandbox.win_rate ?? 0) >= 0.4
                              ? "#f59e0b"
                              : "#EF4444"
                        }
                        strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={`${(sandbox.win_rate ?? 0) * 264} 264`}
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-xl font-bold text-white">
                        {pct(sandbox.win_rate)}
                      </span>
                      <span className="text-[9px] text-gray-500">
                        {sandbox.rounds} rounds
                      </span>
                    </div>
                  </div>
                  <div className="flex-1 space-y-1">
                    <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                      Your options vs {sbOppTier} buy
                    </div>
                    {sandbox.alternatives.map((a) => (
                      <Bar
                        key={a.tier}
                        label={`${a.tier} buy`}
                        right={`${pct(a.win_rate)} · ${a.rounds}`}
                        frac={a.win_rate ?? 0}
                        color={
                          a.tier === sbMyTier ? "bg-blue-600" : "bg-gray-600"
                        }
                      />
                    ))}
                  </div>
                </div>
                <div className="text-[10px] text-gray-500">
                  {sbSide} rounds win {pct(sandbox.side_win_rate)} overall in
                  scope.
                </div>
                {sandbox.note && (
                  <div className="text-xs px-2.5 py-2 rounded-lg border border-amber-600/50 bg-amber-950/40 text-amber-200">
                    💡 {sandbox.note}
                  </div>
                )}
              </>
            )}
          </div>
        );
      }
    }
  };

  return (
    <div className="absolute top-16 right-4 z-40 w-[440px] max-w-[calc(100vw-2rem)] bg-black/88 backdrop-blur-md rounded-xl border border-gray-700 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100vh-7.5rem)]">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-700">
        <h3 className="text-xs font-bold text-sky-400 uppercase tracking-wider">
          📊 Analytics
          {scope.match_id != null && (
            <span className="ml-2 text-gray-500 normal-case tracking-normal">
              focused match
            </span>
          )}
        </h3>
        <button
          onClick={onClose}
          className="text-gray-400 hover:text-white text-sm px-1"
          title="Close"
        >
          ✕
        </button>
      </div>

      <div className="flex flex-wrap gap-1 px-2 pt-2 pb-1 border-b border-gray-800">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => onTabChange(t.id)}
            className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
              tab === t.id
                ? "bg-sky-500/90 text-black"
                : "bg-gray-800/70 text-gray-300 hover:bg-gray-700"
            }`}
            title={t.label}
          >
            <span aria-hidden className="mr-1">
              {t.icon}
            </span>
            {t.label}
          </button>
        ))}
      </div>

      <div className="p-3 overflow-y-auto">{renderBody()}</div>
    </div>
  );
};

export default AnalyticsPanel;
