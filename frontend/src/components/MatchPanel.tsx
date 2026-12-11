import React from "react";
import { Match, TournamentBrief } from "@/lib/api";
import { SkeletonRows } from "./Skeleton";

interface MatchPanelProps {
  open: boolean;
  onClose: () => void;
  /** current list, already filtered by search/tournament and date-ordered */
  matches: Match[];
  tournaments: TournamentBrief[];
  loading: boolean;
  query: string;
  onQueryChange: (q: string) => void;
  tournament: string;
  onTournamentChange: (t: string) => void;
  /** null = every match feeds the heatmap; otherwise the explicit selection */
  selectedIds: number[] | null;
  onToggleMatch: (id: number) => void;
  /** scope the heatmap to everything currently listed */
  onSelectShown: () => void;
  /** back to "all matches" (and clear the tournament filter) */
  onResetAll: () => void;
}

function shortDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
  });
}

/**
 * Match browser: free-text search (event or team name), a tournament
 * dropdown that scopes the heatmap to a whole event, and per-match checkboxes
 * for picking a subset. The list always reads newest-first.
 */
const MatchPanel: React.FC<MatchPanelProps> = ({
  open,
  onClose,
  matches,
  tournaments,
  loading,
  query,
  onQueryChange,
  tournament,
  onTournamentChange,
  selectedIds,
  onToggleMatch,
  onSelectShown,
  onResetAll,
}) => {
  if (!open) return null;

  const scoped = selectedIds !== null;

  return (
    <div className="absolute bottom-44 right-6 w-[25rem] max-h-[46vh] z-40 flex flex-col bg-black/85 backdrop-blur-md rounded-xl border border-gray-700 shadow-2xl overflow-hidden">
      <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-gray-700">
        <h3 className="text-xs font-bold text-blue-400 uppercase tracking-wider">
          Match Browser
        </h3>
        <button
          onClick={onClose}
          className="text-gray-400 hover:text-white text-sm leading-none px-1"
          title="Close"
        >
          ✕
        </button>
      </div>

      {/* scope banner: always visible so a narrowed heatmap is never a surprise */}
      <div className="flex items-center justify-between gap-2 px-4 py-2 bg-gray-900/80 border-b border-gray-700 text-[11px]">
        <span className="text-gray-300 truncate">
          🔥 Heatmap:{" "}
          {scoped ? (
            <span className="text-amber-300 font-semibold">
              {selectedIds.length} match{selectedIds.length === 1 ? "" : "es"}
            </span>
          ) : (
            <span className="text-emerald-300">all matches</span>
          )}
        </span>
        {scoped && (
          <button
            onClick={onResetAll}
            className="text-gray-400 hover:text-white underline shrink-0"
          >
            reset
          </button>
        )}
      </div>

      <div className="flex gap-2 px-4 py-2 border-b border-gray-700">
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder='Search "Masters", "Cloud9"…'
          className="flex-1 min-w-0 bg-gray-800 text-white text-sm rounded px-2 py-1 border border-gray-600 focus:ring-2 focus:ring-blue-500 placeholder:text-gray-500"
        />
        <select
          value={tournament}
          onChange={(e) => onTournamentChange(e.target.value)}
          className="bg-gray-800 text-white text-sm rounded px-2 py-1 border border-gray-600 focus:ring-2 focus:ring-blue-500 max-w-[9rem]"
          title="Scope the heatmap to a whole tournament"
        >
          <option value="all">All events</option>
          {tournaments.map((t) => (
            <option key={t.tournament} value={t.tournament}>
              {t.tournament} ({t.match_count})
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center justify-between px-4 py-1.5 border-b border-gray-700 text-[11px]">
        <span className="text-gray-500">
          {loading
            ? "loading…"
            : `${matches.length} match${matches.length === 1 ? "" : "es"} · newest first`}
        </span>
        <span className="flex gap-3">
          <button
            onClick={onSelectShown}
            className="text-blue-400 hover:text-blue-300 underline"
            title="Heatmap uses exactly the matches listed here"
          >
            select shown
          </button>
          <button
            onClick={onResetAll}
            className="text-gray-400 hover:text-white underline"
          >
            all
          </button>
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-1">
        {loading && <SkeletonRows rows={7} className="px-2 py-3" />}
        {matches.length === 0 && !loading && (
          <div className="text-xs text-gray-500 px-2 py-4 text-center">
            No matches found.
          </div>
        )}
        {matches.map((m) => {
          const checked = selectedIds === null || selectedIds.includes(m.match_id);
          return (
            <label
              key={m.match_id}
              className="flex items-start gap-2 px-2 py-1.5 rounded hover:bg-gray-800/70 cursor-pointer text-sm"
              title={`${m.tournament ?? ""} ${m.stage ? "· " + m.stage : ""}`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggleMatch(m.match_id)}
                className="mt-0.5 accent-blue-500 shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-gray-200 truncate">
                    {m.team1_name || "?"}{" "}
                    <span className="text-gray-500">vs</span>{" "}
                    {m.team2_name || "?"}
                    {(m.team1_score > 0 || m.team2_score > 0) && (
                      <span className="ml-1.5 font-mono text-[10px] px-1 py-px rounded bg-gray-800 text-emerald-300 border border-gray-700">
                        {m.team1_score}–{m.team2_score}
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] font-mono text-gray-500 shrink-0">
                    {shortDate(m.scheduled_start)}
                  </span>
                </span>
                <span className="block text-[10px] text-gray-500 truncate">
                  {m.tournament}
                  {m.stage ? ` · ${m.stage}` : ""}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
};

export default MatchPanel;
