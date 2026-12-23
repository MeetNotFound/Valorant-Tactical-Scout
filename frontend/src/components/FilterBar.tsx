import React from "react";

interface FilterBarProps {
  maps: string[];
  agents: { id: string; name: string }[];
  players?: { id: string; name: string }[];
  abilities?: string[];
  /** total rounds on the current map (bounds the round-range selects) */
  totalRounds?: number;
  onMapChange: (map: string) => void;
  onAgentChange: (agent: string) => void;
  onSideChange: (side: string) => void;
  onPlayerChange?: (player: string) => void;
  onAbilityChange?: (ability: string) => void;
  onRoundRangeChange?: (from: number, to: number) => void;
  /** coach tools: anti-strat panel, playbook, Cloud9 self-scout mode */
  antiStratOpen?: boolean;
  onAntiStratToggle?: () => void;
  playbookOpen?: boolean;
  onPlaybookToggle?: () => void;
  selfScout?: boolean;
  onSelfScoutToggle?: () => void;
  /** match browser: search events/teams and scope the heatmap */
  matchesOpen?: boolean;
  onMatchesToggle?: () => void;
  /** analytics hub: momentum, duels, economy, comps, standings, H2H, sandbox */
  analyticsOpen?: boolean;
  onAnalyticsToggle?: () => void;
  modelOpen?: boolean;
  onModelToggle?: () => void;
  /** player career page (enabled once a player is picked) */
  careerOpen?: boolean;
  onCareerToggle?: () => void;
  /** rendered in the tools row (the Export dropdown lives here) */
  exportSlot?: React.ReactNode;
  /** matches currently feeding the heatmap (null/undefined = all) */
  scopedMatchCount?: number | null;
  selectedMap: string;
  selectedAgent: string;
  selectedSide: string;
  selectedPlayer?: string;
  selectedAbility?: string;
  roundFrom?: number;
  roundTo?: number;
}

const selectCls =
  "bg-gray-800 text-white rounded px-2 py-1 border border-gray-600 focus:ring-2 focus:ring-blue-500";

const toolCls = (active: boolean, activeCls: string) =>
  `px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors ${
    active
      ? activeCls
      : "bg-gray-800 border-gray-600 text-gray-300 hover:border-gray-400"
  }`;

const FilterBar: React.FC<FilterBarProps> = ({
  maps,
  agents,
  players = [],
  abilities = [],
  totalRounds = 24,
  onMapChange,
  onAgentChange,
  onSideChange,
  onPlayerChange,
  onAbilityChange,
  onRoundRangeChange,
  antiStratOpen,
  onAntiStratToggle,
  playbookOpen,
  onPlaybookToggle,
  selfScout,
  onSelfScoutToggle,
  matchesOpen,
  onMatchesToggle,
  analyticsOpen,
  onAnalyticsToggle,
  modelOpen,
  onModelToggle,
  careerOpen,
  onCareerToggle,
  exportSlot,
  scopedMatchCount,
  selectedMap,
  selectedAgent,
  selectedSide,
  selectedPlayer = "all",
  selectedAbility = "all",
  roundFrom = 1,
  roundTo,
}) => {
  const to = Math.min(roundTo ?? totalRounds, totalRounds);
  const from = Math.min(roundFrom, to);

  return (
    <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex flex-wrap justify-center items-center gap-2 max-w-[860px] bg-black/80 backdrop-blur-md p-4 rounded-xl border border-gray-700">
      <div className="flex items-center gap-2 text-sm text-gray-300">
        <span className="font-medium">Map:</span>
        <select
          value={selectedMap}
          onChange={(e) => onMapChange(e.target.value)}
          className={selectCls}
        >
          {maps.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2 text-sm text-gray-300">
        <span className="font-medium">Agent:</span>
        <select
          value={selectedAgent}
          onChange={(e) => onAgentChange(e.target.value)}
          className={selectCls}
        >
          <option value="all">All Agents</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2 text-sm text-gray-300">
        <span className="font-medium">Side:</span>
        <select
          value={selectedSide}
          onChange={(e) => onSideChange(e.target.value)}
          className={selectCls}
        >
          <option value="all">All</option>
          <option value="attack">Attack</option>
          <option value="defend">Defend</option>
        </select>
      </div>

      <div className="flex items-center gap-2 text-sm text-gray-300">
        <span className="font-medium">Ability:</span>
        <select
          value={selectedAbility}
          onChange={(e) => onAbilityChange?.(e.target.value)}
          className={selectCls}
        >
          <option value="all">All Utility</option>
          {abilities.map((a) => (
            <option key={a} value={a}>
              {a.replace(/[-_]/g, " ")}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-1 text-sm text-gray-300">
        <span className="font-medium">Rounds:</span>
        <select
          value={from}
          onChange={(e) => onRoundRangeChange?.(parseInt(e.target.value, 10), to)}
          className={selectCls}
          title="First round of the heatmap window (pistol rounds = 1 and 13)"
        >
          {Array.from({ length: totalRounds }, (_, i) => i + 1).map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <span className="text-gray-500">–</span>
        <select
          value={to}
          onChange={(e) => onRoundRangeChange?.(from, parseInt(e.target.value, 10))}
          className={selectCls}
          title="Last round of the heatmap window"
        >
          {Array.from({ length: totalRounds }, (_, i) => i + 1)
            .filter((r) => r >= from)
            .map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
        </select>
      </div>

      <div className="flex items-center gap-2 text-sm text-gray-300">
        <span className="font-medium">Player:</span>
        <select
          value={selectedPlayer}
          onChange={(e) => onPlayerChange?.(e.target.value)}
          className={selectCls}
          title="Opens the Operator profiler for this player"
        >
          <option value="all">None</option>
          {players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || p.id}
            </option>
          ))}
        </select>
      </div>

      <div className="w-px h-6 bg-gray-700 mx-1" aria-hidden />

      <button
        onClick={onAnalyticsToggle}
        className={toolCls(!!analyticsOpen, "bg-sky-500/90 border-sky-400 text-black")}
        title="Analytics hub: round momentum, opening duels & post-plants, economy, agent comps, standings, head-to-head, what-would-I-do sandbox"
      >
        📊 Analytics
      </button>
      <button
        onClick={onModelToggle}
        className={toolCls(!!modelOpen, "bg-sky-500/90 border-sky-400 text-black")}
        title="Round win-probability model: what moved this round's prediction and what would have changed it (counterfactuals)"
      >
        ⬡ Model
      </button>
      <button
        onClick={onCareerToggle}
        disabled={selectedPlayer === "all"}
        className={`${toolCls(!!careerOpen, "bg-emerald-500/90 border-emerald-400 text-black")} ${
          selectedPlayer === "all" ? "opacity-40 cursor-not-allowed" : ""
        }`}
        title="Player career page: totals, per-map/per-agent splits, recent games (pick a player first)"
      >
        🧑 Career
      </button>
      {exportSlot}
      <button
        onClick={onMatchesToggle}
        className={toolCls(!!matchesOpen, "bg-rose-500/90 border-rose-400 text-black")}
        title="Match browser: search events or teams, scope the heatmap to a tournament"
      >
        🗂️ Matches
        {scopedMatchCount != null && (
          <span className="ml-1 font-mono">{scopedMatchCount}</span>
        )}
      </button>
      <button
        onClick={onAntiStratToggle}
        className={toolCls(!!antiStratOpen, "bg-purple-500/90 border-purple-400 text-black")}
        title="Rules-engine recommendations: side splits, pistols, post-plants, map pool, Operator impact"
      >
        🧠 Anti-Strat
      </button>
      <button
        onClick={onPlaybookToggle}
        className={toolCls(!!playbookOpen, "bg-amber-500/90 border-amber-400 text-black")}
        title="Save/load filter setups and coach notes (stored locally)"
      >
        📘 Playbook
      </button>
      <button
        onClick={onSelfScoutToggle}
        className={toolCls(!!selfScout, "bg-sky-500/90 border-sky-400 text-black")}
        title="Self-Scout mode: analyse Cloud9 - roster filter, player list and anti-strat all switch to C9"
      >
        ☁️ Self-Scout
      </button>
    </div>
  );
};

export default FilterBar;
