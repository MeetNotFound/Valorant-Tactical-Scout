import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useShellData, initials } from "./data";
import { mapImage, playerPhoto } from "@/lib/images";
import MonoPlate from "./MonoPlate";
import DetailDialog, { DialogRequest } from "./DetailDialog";
import OverviewView from "./views/OverviewView";
import MapsView from "./views/MapsView";
import PlayersView from "./views/PlayersView";
import MatchesView from "./views/MatchesView";
import WorkspaceView from "./views/WorkspaceView";

export type ShellView =
  | "overview"
  | "maps"
  | "players"
  | "matches"
  | "workspace";

const VIEW_META: Record<ShellView, { title: string; crumb: string }> = {
  overview: { title: "Overview", crumb: "Overview" },
  maps: { title: "Map pool", crumb: "Maps" },
  players: { title: "Roster", crumb: "Players" },
  matches: { title: "Match history", crumb: "Matches" },
  workspace: { title: "3D Workspace", crumb: "Workspace" },
};

/* D10-style welcome: split text so each glyph joins the line in sequence.
   Spaces stay plain text nodes so textContent is byte-identical. */
function letters(text: string, base: number, step: number): React.ReactNode[] {
  return Array.from(text).map((ch, i) =>
    ch === " " ? (
      ` `
    ) : (
      <span
        key={i}
        className="ltr"
        style={{ animationDelay: `${base + i * step}ms` }}
      >
        {ch}
      </span>
    ),
  );
}

const NAV: { view: ShellView; label: string; icon: React.ReactNode }[] = [
  {
    view: "overview",
    label: "Overview",
    icon: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
  },
  {
    view: "maps",
    label: "Maps",
    icon: (
      <>
        <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" />
        <path d="M9 4v14M15 6v14" />
      </>
    ),
  },
  {
    view: "players",
    label: "Players",
    icon: (
      <>
        <path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20" />
        <circle cx="9.5" cy="7" r="3.5" />
        <path d="M17 4.2a3.5 3.5 0 0 1 0 6.6M21 20v-1.5a4 4 0 0 0-3-3.8" />
      </>
    ),
  },
  {
    view: "matches",
    label: "Matches",
    icon: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
        <circle cx="12" cy="12" r="2.5" />
      </>
    ),
  },
  {
    view: "workspace",
    label: "Workspace",
    icon: (
      <>
        <path d="M21 8 12 3 3 8v8l9 5 9-5V8Z" />
        <path d="M3 8l9 5 9-5" />
        <path d="M12 13v8" />
      </>
    ),
  },
];

/** boot view from the URL: ?view= wins; legacy deep links (?match=, ?tab=)
 * belong to the 3D workspace; otherwise the overview */
function readView(): ShellView {
  try {
    const p = new URLSearchParams(window.location.search);
    const v = p.get("view");
    if (v && v in VIEW_META) return v as ShellView;
    if (p.get("match") || p.get("tab")) return "workspace";
  } catch {
    /* SSR/no window - fall through */
  }
  return "overview";
}

/** mirror the view into ?view= without touching the workspace's own params
 * (map, match, tab, ... stay exactly as they are) */
function writeView(v: ShellView): void {
  const p = new URLSearchParams(window.location.search);
  if (v === "overview") p.delete("view");
  else p.set("view", v);
  const qs = p.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`
  );
}

const Shell: React.FC = () => {
  const data = useShellData();
  const [view, setViewState] = useState<ShellView>(readView);
  const [prevView, setPrevView] = useState<ShellView>("overview");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<DialogRequest | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const toastTimer = useRef<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const goto = useCallback(
    (next: ShellView) => {
      if (view !== "workspace") setPrevView(view);
      writeView(next);
      setViewState(next);
    },
    [view]
  );

  /** jump into the 3D workspace with optional focus (?match= / ?map=) */
  const enterWorkspace = useCallback(
    (focus?: { match?: number; map?: string }) => {
      const p = new URLSearchParams(window.location.search);
      if (focus?.match != null) p.set("match", String(focus.match));
      if (focus?.map) p.set("map", focus.map);
      p.set("view", "workspace");
      const qs = p.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`
      );
      if (view !== "workspace") setPrevView(view);
      setViewState("workspace");
    },
    [view]
  );

  const sync = useCallback(() => {
    data.reload();
    setSyncedAt(new Date());
    showToast("Dataset refreshed");
  }, [data, showToast]);

  // ⌘K / Ctrl+K focuses the search field, like the design preview
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        setSearchOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // close the search popover on outside click or Escape
  useEffect(() => {
    if (!searchOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!searchWrapRef.current?.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        searchRef.current?.blur();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [searchOpen]);

  /** global results across players, matches and maps — feeds the popover */
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const players = data.playersAll
      .filter((p) =>
        `${p.name || ""} ${p.team || ""} ${p.player_id}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 6);
    const matches = data.recentAll
      .filter((m) =>
        `${m.team1_name || ""} ${m.team2_name || ""} ${m.tournament || ""} ${
          m.stage || ""
        }`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 6);
    const maps = data.mapStats
      .filter((m) => `${m.name} ${m.map_id}`.toLowerCase().includes(q))
      .slice(0, 4);
    return { players, matches, maps };
  }, [query, data.playersAll, data.recentAll, data.mapStats]);

  const pickResult = useCallback(
    (r: { kind: "player" | "match" | "map"; value: unknown }) => {
      setSearchOpen(false);
      searchRef.current?.blur();
      if (r.kind === "player") {
        const p = r.value as {
          player_id: string;
          name?: string | null;
        };
        setDialog({ kind: "player", playerId: p.player_id, name: p.name });
      } else if (r.kind === "match") {
        const m = r.value as { match_id: number };
        setDialog({ kind: "match", matchId: m.match_id });
      } else {
        setDialog({ kind: "map", stat: r.value as never });
      }
    },
    []
  );

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    []
  );

  /* every view starts at the top: the shell scrolls the window, so a
     players -> matches switch must not inherit the previous scroll offset */
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [view]);

  const meta = VIEW_META[view];
  const viewProps = {
    data,
    query,
    onOpen: setDialog,
    goto,
    enterWorkspace,
  };

  return (
    <>
      <div className="app od-root">
        <aside className="rail">
          <div className="rail-title">Contents</div>
          <nav className="nav" aria-label="Primary">
            {NAV.map((item, i) => (
              <button
                key={item.view}
                className={
                  "nav-item" + (view === item.view ? " is-active" : "")
                }
                type="button"
                aria-current={view === item.view ? "page" : undefined}
                onClick={() => goto(item.view)}
                data-num={String(i + 1).padStart(2, "0")}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
          <div className="rail-foot">
            <span className="tag">
              {data.loading
                ? "Loading…"
                : data.evidence
                ? `${data.evidence.total_matches_analyzed} matches`
                : "API offline"}
            </span>
            <span>
              {syncedAt
                ? `Synced ${syncedAt.toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
                : "Live"}
            </span>
          </div>
        </aside>

        <div className="shell">
          <header className="topbar masthead">
            <div className="wordmark">
              {letters("VALORANT ", 60, 26)}
              <span className="wm-sep ltr" style={{ animationDelay: "268ms" }}>
                /
              </span>
              {letters(" TACTICAL SCOUT", 268, 26)}
            </div>
            <div className="edition">Analyst edition · 2026</div>
            <div className="mast-tools">
              <span className="live">
                <i aria-hidden="true" />
                Live
              </span>
              <div className="search-wrap" ref={searchWrapRef}>
                <label className={"search" + (query ? " has-clear" : "")}>
                  <svg
                    className="od-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    ref={searchRef}
                    id="searchInput"
                    type="search"
                    placeholder="Search players, maps, matches"
                    aria-label="Search players, maps, and matches"
                    aria-expanded={searchOpen && !!results}
                    aria-controls="searchResults"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setSearchOpen(true);
                    }}
                    onFocus={() => setSearchOpen(true)}
                  />
                </label>

                {query && (
                  <button
                    className="search-clear"
                    type="button"
                    title="Clear search"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      setSearchOpen(true);
                      searchRef.current?.focus();
                    }}
                  >
                    <svg
                      className="od-icon"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M6 6l12 12M18 6 6 18" />
                    </svg>
                  </button>
                )}

                {searchOpen && results && (
                  <div
                    className="search-pop"
                    id="searchResults"
                    role="listbox"
                    aria-label="Search results"
                  >
                    {results.players.length > 0 && (
                      <>
                        <div className="sr-group">Players</div>
                        {results.players.map((p) => (
                          <button
                            key={`p-${p.player_id}`}
                            type="button"
                            className="sr-item"
                            role="option"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              pickResult({
                                kind: "player",
                                value: p,
                              })
                            }
                          >
                            <MonoPlate
                              className="mono-av sr-av"
                              letters={initials(p.name || p.player_id)}
                              src={playerPhoto(p.player_id)}
                            />
                            <span className="sr-main">
                              <strong>{p.name || p.player_id}</strong>
                              <span>
                                {p.team || "—"}
                                {p.top_agent
                                  ? ` · ${p.top_agent}`
                                  : ""}
                              </span>
                            </span>
                          </button>
                        ))}
                      </>
                    )}

                    {results.matches.length > 0 && (
                      <>
                        <div className="sr-group">Matches</div>
                        {results.matches.map((m) => (
                          <button
                            key={`m-${m.match_id}`}
                            type="button"
                            className="sr-item"
                            role="option"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              pickResult({ kind: "match", value: m })
                            }
                          >
                            <span className="sr-kind match">Match</span>
                            <span className="sr-main">
                              <strong>
                                {m.team1_name || "TBD"} vs{" "}
                                {m.team2_name || "TBD"}
                              </strong>
                              <span>
                                {m.tournament || "—"}
                                {m.stage ? ` · ${m.stage}` : ""}
                              </span>
                            </span>
                          </button>
                        ))}
                      </>
                    )}

                    {results.maps.length > 0 && (
                      <>
                        <div className="sr-group">Maps</div>
                        {results.maps.map((m) => (
                          <button
                            key={`map-${m.map_id}`}
                            type="button"
                            className="sr-item"
                            role="option"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              pickResult({ kind: "map", value: m })
                            }
                          >
                            {mapImage(m.map_id) ? (
                              <img
                                className="sr-map-ico"
                                src={mapImage(m.map_id)!}
                                alt=""
                                onError={(e) => {
                                  e.currentTarget.style.display = "none";
                                }}
                              />
                            ) : (
                              <span className="sr-kind map">Map</span>
                            )}
                            <span className="sr-main">
                              <strong>{m.name}</strong>
                              <span>
                                {m.games} maps ·{" "}
                                {m.atk_win_rate != null
                                  ? `${Math.round(m.atk_win_rate * 100)}% ATK`
                                  : "—"}
                              </span>
                            </span>
                          </button>
                        ))}
                      </>
                    )}

                    {results.players.length === 0 &&
                      results.matches.length === 0 &&
                      results.maps.length === 0 && (
                        <div className="sr-empty">
                          Nothing matches “{query.trim()}”
                        </div>
                      )}
                  </div>
                )}
              </div>
              <button
                className="btn btn-ghost"
                id="syncBtn"
                type="button"
                title="Re-fetch the dataset"
                onClick={sync}
              >
                <svg
                  className="od-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 11a8 8 0 0 0-14.3-4.7L4 8M4 4v4h4" />
                  <path d="M4 13a8 8 0 0 0 14.3 4.7L20 16M20 20v-4h-4" />
                </svg>
                <span className="btn-label">Sync</span>
              </button>
              <div className="identity" title="Analyst profile" aria-hidden="true">
                AK
              </div>
            </div>
          </header>

          <main className="content">
            <div className="page-head">
              <div className="eyebrow">
                Scouting / <span>{meta.crumb}</span>
              </div>
              <h1 className="page-title" key={meta.title}>
                {letters(meta.title, 150, 34)}
              </h1>
              <p>
                Every figure below is computed from{" "}
                <span className="num">
                  {data.evidence ? data.evidence.total_matches_analyzed : "—"}
                </span>{" "}
                analysed matches.
              </p>
            </div>
            {data.error ? (
              <div className="empty-note" style={{ padding: "48px 16px" }}>
                <strong>API unreachable</strong>
                <span>{data.error}</span>
                <button className="btn btn-ghost" type="button" onClick={sync}>
                  Retry
                </button>
              </div>
            ) : data.loading && !data.loaded && view !== "workspace" ? (
              <div className="empty-note" style={{ padding: "48px 16px" }}>
                <strong>Loading dataset…</strong>
                <span>Fetching matches, maps and rosters from the API.</span>
              </div>
            ) : (
              <div
                className={
                  "view-stage" + (view === "workspace" ? " is-static" : "")
                }
                key={view}
              >
                {view === "overview" && <OverviewView {...viewProps} />}
                {view === "maps" && <MapsView {...viewProps} />}
                {view === "players" && <PlayersView {...viewProps} />}
                {view === "matches" && <MatchesView {...viewProps} />}
                {view === "workspace" && (
                  <WorkspaceView
                    onExit={() => goto(prevView === "workspace" ? "overview" : prevView)}
                  />
                )}
                {view !== "workspace" && (
                  <footer className="disclosure">
                    <span>
                      Data from the GRID match dataset · Cloud9 × JetBrains
                      Hackathon 2026 — demo build, not an official VCT
                      broadcast product.
                    </span>
                  </footer>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      <DetailDialog
        req={dialog}
        onClose={() => setDialog(null)}
        data={data}
        onEnterWorkspace={(focus) => {
          setDialog(null);
          enterWorkspace(focus);
        }}
      />

      <div
        className={"toast od-root" + (toast ? " show" : "")}
        role="status"
        aria-live="polite"
      >
        <svg
          className="od-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m5 12 5 5L20 7" />
        </svg>
        <span>{toast ?? ""}</span>
      </div>
    </>
  );
};

export default Shell;
