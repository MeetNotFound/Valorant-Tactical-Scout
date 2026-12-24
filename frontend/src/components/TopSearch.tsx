import React, { useCallback, useEffect, useRef, useState } from "react";
import { Match, getMatches } from "@/lib/api";

interface TopSearchProps {
  /** pick a suggestion: the whole app re-scopes to this match */
  onSelectMatch: (m: Match) => void;
  /** match currently focused - renders the chip under the bar */
  focused: Match | null;
  onClearFocus: () => void;
}

function shortDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
  });
}

/**
 * Google-style match search: a bar at the top of the screen with live
 * suggestions (tournament / stage / team, newest first). Picking one fires
 * `onSelectMatch` and the Dashboard re-scopes everything - map, round 1,
 * round counter, heat, replay, evidence, anti-strat and operator profile -
 * to that match. A chip under the bar shows (and clears) the focus.
 */
const TopSearch: React.FC<TopSearchProps> = ({
  onSelectMatch,
  focused,
  onClearFocus,
}) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Match[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);

  // debounced suggestion fetch (same 300ms as the match browser)
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const data = await getMatches({ q, limit: 8 });
        setResults(data);
        setActive(-1);
      } catch (err) {
        console.warn("Match search failed", err);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  // close when clicking/tapping outside the bar
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const choose = useCallback(
    (m: Match) => {
      setOpen(false);
      setActive(-1);
      onSelectMatch(m);
    },
    [onSelectMatch]
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!results.length) return;
        e.preventDefault();
        setOpen(true);
        setActive((prev) => {
          const next = e.key === "ArrowDown" ? prev + 1 : prev - 1;
          if (next < 0) return results.length - 1;
          if (next >= results.length) return 0;
          return next;
        });
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const pick = active >= 0 ? results[active] : results[0];
        if (pick) choose(pick);
      }
    },
    [results, active, choose]
  );

  const showList = open && query.trim().length > 0;

  return (
    <div
      ref={wrapRef}
      className="absolute top-3 left-1/2 -translate-x-1/2 z-[60] w-[min(32rem,44vw)]"
    >
      <div className="flex items-center bg-black/85 backdrop-blur-md border border-gray-700 rounded-full shadow-2xl focus-within:border-blue-500 transition-colors">
        <span className="pl-3.5 text-gray-400 select-none" aria-hidden>
          <svg
            className="od-icon"
            style={{ fontSize: "16px" }}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </span>
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            if (results.length) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          placeholder='Search matches — "Masters Toronto", "Cloud9"…'
          aria-label="Search matches"
          className="flex-1 min-w-0 bg-transparent px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500"
        />
        {loading && (
          <span className="pr-4 text-[11px] text-gray-500" aria-hidden>
            …
          </span>
        )}
      </div>

      {showList && (
        <div className="absolute left-0 right-0 top-full mt-1.5 bg-black/95 border border-gray-700 rounded-xl shadow-2xl overflow-hidden">
          {results.length === 0 && !loading && (
            <div className="px-4 py-3 text-xs text-gray-500">
              No matches for “{query.trim()}”.
            </div>
          )}
          {results.map((m, i) => (
            <button
              key={m.match_id}
              onMouseDown={(e) => e.preventDefault()} // keep input focus
              onClick={() => choose(m)}
              onMouseEnter={() => setActive(i)}
              className={`block w-full text-left px-4 py-2 transition-colors ${
                i === active ? "bg-gray-800" : "hover:bg-gray-800/60"
              }`}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-gray-100 truncate">
                  {m.team1_name || "?"}{" "}
                  <span className="text-gray-500">vs</span>{" "}
                  {m.team2_name || "?"}
                  {(m.team1_score > 0 || m.team2_score > 0) && (
                    <span className="ml-1.5 font-mono text-[11px] px-1.5 py-0.5 rounded bg-gray-800 text-emerald-300 border border-gray-700">
                      {m.team1_score}–{m.team2_score}
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-mono text-gray-500 shrink-0">
                  {shortDate(m.scheduled_start)}
                </span>
              </span>
              <span className="block text-[11px] text-gray-500 truncate">
                {m.tournament || "—"}
                {m.stage ? ` · ${m.stage}` : ""}
                {m.map ? ` · ${m.map}` : ""}
              </span>
            </button>
          ))}
          <div className="px-4 py-1.5 border-t border-gray-800 text-[10px] text-gray-500">
            ↑↓ navigate · Enter open · newest first
          </div>
        </div>
      )}

      {focused && (
        <div className="mt-1.5 flex items-center gap-2 px-3 py-1.5 bg-black/85 border border-gray-700 text-gray-200">
          <span className="w-2 h-2 shrink-0 bg-red-500" aria-hidden />
          <span className="truncate">
            <span className="font-medium">
              {focused.team1_name || "?"} vs {focused.team2_name || "?"}
            </span>
            {(focused.team1_score > 0 || focused.team2_score > 0) && (
              <span className="ml-1.5 font-mono text-[11px] px-1.5 py-0.5 bg-emerald-500/20 text-emerald-200 border border-emerald-500/40">
                {focused.team1_score}–{focused.team2_score}
              </span>
            )}
            <span className="text-blue-300/70">
              {" "}
              · {focused.tournament || "—"}
              {focused.stage ? ` · ${focused.stage}` : ""}
              {focused.scheduled_start
                ? ` · ${shortDate(focused.scheduled_start)}`
                : ""}
            </span>
          </span>
          <button
            onClick={onClearFocus}
            className="ml-auto shrink-0 w-5 h-5 flex items-center justify-center text-gray-500 hover:text-red-500"
            title="Clear match focus (back to the whole dataset)"
            aria-label="Clear match focus"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
};

export default TopSearch;
