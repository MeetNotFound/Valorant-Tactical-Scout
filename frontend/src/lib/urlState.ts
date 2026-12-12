/**
 * Shareable URLs + persistent match focus.
 *
 * Every meaningful filter (map, agent, side, ability, player, round window,
 * match focus, tournament scope) is mirrored into the query string with
 * `history.replaceState`, so copying the address bar reproduces the exact
 * view. The match focus id also lands in localStorage so a reload restores
 * the focused match even without the URL param.
 */

export interface UrlState {
  map?: string;
  agent?: string;
  side?: string;
  ability?: string;
  player?: string;
  from?: number;
  to?: number;
  /** focused match id (search-chip match) */
  match?: number;
  tournament?: string;
  /** open analytics tab, so a link can deep-link to e.g. the economy view */
  tab?: string;
}

const FOCUS_KEY = "valscout.focus.v1";

/** read the current query string into a state object (undefined = default) */
export function readUrlState(): UrlState {
  const p = new URLSearchParams(window.location.search);
  const out: UrlState = {};
  const str = (k: string) => {
    const v = p.get(k);
    return v && v.length ? v : undefined;
  };
  out.map = str("map");
  out.agent = str("agent");
  out.side = str("side");
  out.ability = str("ability");
  out.player = str("player");
  out.tournament = str("tournament");
  out.tab = str("tab");
  const num = (k: string) => {
    const v = parseInt(p.get(k) || "", 10);
    return Number.isFinite(v) ? v : undefined;
  };
  out.from = num("from");
  out.to = num("to");
  out.match = num("match");
  return out;
}

/** mirror the state into the URL, dropping default/empty values so shared
 * links stay clean (`?map=Haven&match=2748743` instead of a wall of params) */
export function writeUrlState(s: UrlState): void {
  const p = new URLSearchParams(window.location.search);
  const set = (k: string, v: string | number | undefined, dflt?: string | number) => {
    if (v == null || v === "" || v === dflt) p.delete(k);
    else p.set(k, String(v));
  };
  set("map", s.map, "Ascent");
  set("agent", s.agent, "all");
  set("side", s.side, "all");
  set("ability", s.ability, "all");
  set("player", s.player, "all");
  set("from", s.from, 1);
  set("to", s.to);
  set("match", s.match);
  set("tournament", s.tournament, "all");
  // only mirrored while the analytics panel is open - a closed panel's tab is
  // not part of the view, and "momentum" is the default so it is dropped too
  set("tab", s.tab, "momentum");
  const qs = p.toString();
  const url = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", url);
}

/** remember the focused match across reloads */
export function saveFocusId(id: number | null): void {
  try {
    if (id == null) localStorage.removeItem(FOCUS_KEY);
    else localStorage.setItem(FOCUS_KEY, String(id));
  } catch {
    /* private mode / storage full - URL param still covers sharing */
  }
}

/** last focused match id, if any */
export function loadFocusId(): number | null {
  try {
    const raw = localStorage.getItem(FOCUS_KEY);
    if (!raw) return null;
    const id = parseInt(raw, 10);
    return Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}

/** copy the current URL to the clipboard (share button) */
export async function copyShareUrl(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(window.location.href);
    return true;
  } catch {
    return false;
  }
}
