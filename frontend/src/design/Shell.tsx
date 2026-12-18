import React, { useCallback, useEffect, useRef, useState } from "react";
import { useShellData } from "./data";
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
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    []
  );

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
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              C9
            </span>
            <span className="brand-text">
              <strong>Tactical Scout</strong>
              <span>Cloud9 · Analyst</span>
            </span>
          </div>
          <nav className="nav" aria-label="Primary">
            {NAV.map((item) => (
              <button
                key={item.view}
                className={
                  "nav-item" + (view === item.view ? " is-active" : "")
                }
                type="button"
                aria-current={view === item.view ? "page" : undefined}
                onClick={() => goto(item.view)}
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
                  {item.icon}
                </svg>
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
            <span>{data.evidence?.data_source ?? "GRID dataset"}</span>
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
          <header className="topbar">
            <div className="topbar-lead">
              <p className="eyebrow">
                Scouting / <span>{meta.crumb}</span>
              </p>
              <h1 className="page-title">{meta.title}</h1>
            </div>
            <div className="topbar-tools">
              <label className="search">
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
                  autoComplete="off"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <kbd className="kbd" aria-hidden="true">
                  ⌘K
                </kbd>
              </label>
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
              <>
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
                      Live analysis of the ingested GRID match dataset — hackathon
                      demo, not an official VCT broadcast product.
                    </span>
                    <span>Cloud9 × JetBrains Hackathon 2026</span>
                  </footer>
                )}
              </>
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
