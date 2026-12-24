import React, { useEffect, useMemo, useState } from "react";
import { getMLInsights, Match, MLInsights } from "@/lib/api";
import { playerPhoto, teamLogo } from "@/lib/images";
import {
  agentRole,
  c9Result,
  compact,
  initials,
  opponentOf,
  pct,
  relDate,
  teamMono,
  titleCase,
} from "../data";
import MonoPlate from "../MonoPlate";
import { ViewProps } from "./props";

const ICON_TARGET = (
  <>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3" />
  </>
);
const ICON_SHIELD = (
  <path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z" />
);
const ICON_BOLT = <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />;
const ICON_ARROW = <path d="M7 17 17 7M8 7h9v9" />;
const ICON_CHEVRON = <path d="m9 6 6 6-6 6" />;

function severityIcon(sev?: string): React.ReactNode {
  if (sev === "good") return ICON_SHIELD;
  if (sev === "warn") return ICON_BOLT;
  return ICON_TARGET;
}

const OverviewView: React.FC<ViewProps> = ({ data, query, onOpen, goto }) => {
  const q = query.trim().toLowerCase();
  const { evidence, c9, recentAll, mapStats, comps, notes, standings, playersAll, playersC9, totalGames } =
    data;

  // Model readout: one request per mount, computed server-side from
  // round_stats so the figures always describe the current archive.
  const [mlInsights, setMlInsights] = useState<MLInsights | null>(null);
  useEffect(() => {
    let cancelled = false;
    getMLInsights("Cloud9")
      .then((ins) => {
        if (!cancelled) setMlInsights(ins);
      })
      .catch(() => {
        if (!cancelled) setMlInsights(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const latest: Match | undefined = c9[0] ?? recentAll[0];
  const opp = latest ? opponentOf(latest) : null;
  const wins = c9.filter((m) => c9Result(m) === "W").length;
  const losses = c9.filter((m) => c9Result(m) === "L").length;
  const rate = wins + losses > 0 ? wins / (wins + losses) : null;

  /** team record from the standings table (fallback: C9's own list) */
  const record = (name?: string | null): string => {
    if (!name) return "—";
    const row = standings?.rows.find(
      (r) => (r.team_name || "").trim().toLowerCase() === name.trim().toLowerCase()
    );
    if (row) return `${row.wins}–${row.losses}`;
    if (/cloud9/i.test(name)) return `${wins}–${losses}`;
    return "—";
  };

  // last-five form + current streak for the hero headline
  const last5 = c9.slice(0, 5);
  const last5w = last5.filter((m) => c9Result(m) === "W").length;
  let streakLabel = "Form read unavailable";
  if (last5.length) {
    let n = 0;
    const newest = c9Result(c9[0]);
    for (const m of c9) {
      if (c9Result(m) === newest && newest) n += 1;
      else break;
    }
    streakLabel = newest
      ? `${newest === "W" ? "Won" : "Lost"} ${n} straight · ${last5w} of the last ${last5.length}`
      : `${last5w} of the last ${last5.length}`;
  }

  // rolling series win rate for the form chart (oldest -> newest)
  const chartSrc = c9.length >= 2 ? c9.slice(0, 10).reverse() : [];
  const rolling = chartSrc.map((_, i) => {
    const window = chartSrc.slice(0, i + 1);
    const w = window.filter((m) => c9Result(m) === "W").length;
    return w / window.length;
  });
  const chartPts = rolling.map((v, i) => {
    const x = chartSrc.length > 1 ? 20 + (i * 600) / (chartSrc.length - 1) : 320;
    const y = 184 - v * 143;
    return { x, y, v };
  });
  const trend =
    chartPts.length >= 2
      ? Math.round((chartPts[chartPts.length - 1].v - chartPts[0].v) * 100)
      : 0;

  // agent pick rates: team-games the agent appeared in / every team-game
  const agentPool = (comps?.agents ?? [])
    .slice()
    .sort((a, b) => b.games - a.games)
    .slice(0, 5);
  const teamGames = comps?.team_games || totalGames * 2 || 1;

  const mapPool = mapStats.slice(0, 5);
  const roster = (playersC9.length ? playersC9 : playersAll).slice(0, 4);

  const recentSrc = (c9.length ? c9 : recentAll).slice(0, 8);
  const recentRows = recentSrc
    .filter((m) => {
      if (!q) return true;
      const hay = [
        m.team1_name,
        m.team2_name,
        m.tournament,
        m.stage,
        ...(m.maps ?? []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 4);

  const findingRows = (notes?.findings ?? []).slice(0, 3);

  const gaugeRate = rate ?? 0;

  return (
    <section className="view" data-view="overview" aria-label="Overview">
      <div className="bento">
        {/* hero: Cloud9's latest series + the dataset-wide record gauge */}
        <article className="card hero">
          <div className="hero-top">
            <p className="eyebrow">
              <span className="live-dot" />
              {latest
                ? `${isLatestC9(latest) ? "Cloud9's latest" : "Latest series"} · ${relDate(
                    latest.scheduled_start,
                    true
                  )}`
                : "No series yet"}
            </p>
            <span className="tag">
              {latest
                ? [latest.tournament, latest.stage].filter(Boolean).join(" · ")
                : "—"}
            </span>
          </div>
          <div className="hero-match">
            <div className="team">
              <MonoPlate
                className="team-mono"
                letters={teamMono(latest?.team1_name)}
                src={teamLogo(latest?.team1_name)}
                fit="contain"
              />
              <span className="team-name">
                <strong>{latest?.team1_name ?? "TBD"}</strong>
                <span>{record(latest?.team1_name)} series</span>
              </span>
            </div>
            <span className="vs">vs</span>
            <div className="team">
              <MonoPlate
                className="team-mono opp"
                letters={teamMono(latest?.team2_name)}
                src={teamLogo(latest?.team2_name)}
                fit="contain"
              />
              <span className="team-name">
                <strong>{latest?.team2_name ?? "TBD"}</strong>
                <span>{record(latest?.team2_name)} series</span>
              </span>
            </div>
          </div>
          <div className="hero-body">
            <div className="gauge-wrap">
              <svg
                className="gauge"
                viewBox="0 0 140 140"
                role="img"
                aria-label={`Cloud9 series win rate: ${pct(rate)}`}
              >
                <circle className="gauge-track" cx="70" cy="70" r="56" />
                <circle
                  className="gauge-val"
                  cx="70"
                  cy="70"
                  r="56"
                  style={{
                    strokeDashoffset: 351.86 * (1 - gaugeRate),
                  }}
                />
              </svg>
              <div className="gauge-center">
                <span className="gauge-num">
                  {Math.round(gaugeRate * 100)}
                  <span>%</span>
                </span>
                <span className="gauge-cap">win rate</span>
              </div>
            </div>
            <div className="hero-meta">
              <p className="eyebrow">Form read</p>
              <h2>{streakLabel}</h2>
              <p className="muted">
                Built from {c9.length} Cloud9 series and{" "}
                {evidence ? evidence.total_rounds_analyzed.toLocaleString() : "—"}{" "}
                analyzed rounds in the dataset.
              </p>
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => onOpen({ kind: "scout" })}
              >
                Open scouting report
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
                  {ICON_ARROW}
                </svg>
              </button>
            </div>
          </div>
        </article>

        {/* stage snapshot: real evidence counters */}
        <article className="card stats">
          <div className="card-head">
            <h3>Stage snapshot</h3>
            <span className="tag">
              {evidence ? `${evidence.maps_covered.length} maps` : "…"}
            </span>
          </div>
          <div className="stat-grid">
            <div className="stat">
              <span className="stat-value">
                {evidence ? evidence.total_matches_analyzed : "—"}
              </span>
              <span className="stat-label">Matches</span>
              <span className="stat-sub">total</span>
            </div>
            <div className="stat">
              <span className="stat-value">
                {evidence ? compact(evidence.total_rounds_analyzed) : "—"}
              </span>
              <span className="stat-label">Rounds</span>
              <span className="stat-sub">played</span>
            </div>
            <div className="stat">
              <span className="stat-value">
                {evidence ? evidence.agents_covered : "—"}
              </span>
              <span className="stat-label">Agents</span>
              <span className="stat-sub">tracked</span>
            </div>
            <div className="stat">
              <span className="stat-value">
                {evidence ? evidence.maps_covered.length : "—"}
              </span>
              <span className="stat-label">Maps</span>
              <span className="stat-sub">in pool</span>
            </div>
          </div>
        </article>

        {/* rolling form chart, computed from the C9 series list */}
        <article className="card chart-card">
          <div className="card-head">
            <h3>Recent form</h3>
            <span className="tag">Rolling win rate · last {chartSrc.length}</span>
          </div>
          <div className="chart-holder">
            <svg
              className="form-chart"
              viewBox="0 0 640 200"
              role="img"
              aria-label={`Rolling series win rate across the last ${chartSrc.length} Cloud9 series`}
            >
              <g className="chart-grid">
                <line x1="20" y1="58" x2="620" y2="58" />
                <line x1="20" y1="100" x2="620" y2="100" />
                <line x1="20" y1="142" x2="620" y2="142" />
              </g>
              {chartPts.length >= 2 && (
                <>
                  <path
                    className="chart-area"
                    d={`M20,184 L${chartPts
                      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                      .join(" L")} L620,184 Z`}
                  />
                  <path
                    className="chart-line"
                    pathLength={1000}
                    d={`M${chartPts
                      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                      .join(" L")}`}
                  />
                  <g className="chart-dots">
                    {chartPts.map((p, i) => (
                      <circle key={i} cx={p.x} cy={p.y} r="3" />
                    ))}
                  </g>
                </>
              )}
            </svg>
          </div>
          <div className="chart-cap">
            <span>
              {chartSrc.length
                ? `Map-by-map series index · ${chartSrc.length} most recent`
                : "Not enough series for a trend yet"}
            </span>
            <span>
              Trend{" "}
              <b>
                {chartPts.length >= 2
                  ? `${trend >= 0 ? "+" : ""}${trend} pp`
                  : "—"}
              </b>
            </span>
          </div>
        </article>

        {/* agent pick rates from /matches/comps */}
        <article className="card agents">
          <div className="card-head">
            <h3>Agent pool</h3>
            <span className="tag">Pick rate</span>
          </div>
          <div className="bar-list">
            {agentPool.map((a) => {
              const pick = Math.min(a.games / teamGames, 1);
              return (
                <div className="bar-row" key={a.agent_id}>
                  <span className="bar-name">{titleCase(a.name || a.agent_id)}</span>
                  <span className="bar">
                    <span style={{ width: `${Math.round(pick * 100)}%` }} />
                  </span>
                  <span className="bar-val">{pct(pick)}</span>
                </div>
              );
            })}
            {!agentPool.length && (
              <div className="bar-row">
                <span className="bar-name">Loading…</span>
              </div>
            )}
          </div>
        </article>

        {/* map pool mini: attack lean per map */}
        <article className="card maps-mini">
          <div className="card-head">
            <h3>Map pool</h3>
            <button className="link" type="button" onClick={() => goto("maps")}>
              All maps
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
                {ICON_CHEVRON}
              </svg>
            </button>
          </div>
          <div className="bar-list">
            {mapPool.map((m) => (
              <div className="bar-row" key={m.map_id}>
                <span className="bar-name">{titleCase(m.name)}</span>
                <span className="bar">
                  <span
                    style={{
                      width: `${Math.round((m.atk_win_rate ?? 0) * 100)}%`,
                    }}
                  />
                </span>
                <span className="bar-val">{pct(m.atk_win_rate)}</span>
              </div>
            ))}
            {!mapPool.length && (
              <div className="bar-row">
                <span className="bar-name">Loading…</span>
              </div>
            )}
          </div>
        </article>

        {/* C9 roster card */}
        <article className="card roster">
          <div className="card-head">
            <h3>{playersC9.length ? "Cloud9 roster" : "Form leaders"}</h3>
            <button className="link" type="button" onClick={() => goto("players")}>
              View all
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
                {ICON_CHEVRON}
              </svg>
            </button>
          </div>
          <div className="roster-list">
            {roster.map((p) => (
              <div className="roster-item" key={p.player_id}>
                <MonoPlate
                  className="mono-av"
                  letters={initials(p.name)}
                  src={playerPhoto(p.player_id)}
                />
                <span className="roster-id">
                  <strong>{p.name || p.player_id}</strong>
                  <span>
                    {agentRole(p.top_agent_id ?? p.top_agent)} ·{" "}
                    {p.top_agent ? titleCase(p.top_agent) : "—"}
                  </span>
                </span>
                <span className="roster-stat">
                  <b>{p.kd != null ? p.kd.toFixed(2) : "—"}</b>
                  <span>K/D</span>
                </span>
              </div>
            ))}
            {!roster.length && (
              <div className="roster-item">
                <span className="roster-id">
                  <strong>Loading roster…</strong>
                </span>
              </div>
            )}
          </div>
        </article>

        {/* recent Cloud9 results */}
        <article className="card recent">
          <div className="card-head">
            <h3>Recent matches</h3>
            <button
              className="link"
              type="button"
              onClick={() => goto("matches")}
            >
              History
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
                {ICON_CHEVRON}
              </svg>
            </button>
          </div>
          <div className="recent-list">
            {recentRows.map((m) => {
              const res = c9Result(m) ?? (m.winner_team_id === m.team1_id ? "W" : "L");
              return (
                <button
                  className="recent-item"
                  type="button"
                  key={m.match_id}
                  onClick={() => onOpen({ kind: "match", matchId: m.match_id })}
                >
                  <span className={"result " + (res === "W" ? "w" : "l")}>
                    {res}
                  </span>
                  <span className="recent-main">
                    <strong>{opponentOf(m) ?? m.team1_name ?? "Match"}</strong>
                    <span>
                      {m.team1_score}–{m.team2_score}
                      {(m.maps ?? []).length
                        ? ` · ${m.maps!.map(titleCase).join(" · ")}`
                        : ""}
                    </span>
                  </span>
                  <span className="recent-date">{relDate(m.scheduled_start, true)}</span>
                </button>
              );
            })}
            {!recentRows.length && (
              <div className="recent-item">
                <span className="recent-main">
                  <strong>{q ? "No matches match your search" : "Loading…"}</strong>
                </span>
              </div>
            )}
          </div>
        </article>

        {/* anti-strat findings as scout notes */}
        <article className="card notes">
          <div className="card-head">
            <h3>Scout notes</h3>
            <span className="tag accent">
              {findingRows.length} insight{findingRows.length === 1 ? "" : "s"}
            </span>
          </div>
          <div className="note-list">
            {findingRows.map((f) => (
              <div className="note-item" key={f.key}>
                <svg
                  className="od-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {severityIcon(f.severity)}
                </svg>
                <p>
                  <strong>{f.title}.</strong> {f.detail}
                </p>
              </div>
            ))}
            {!findingRows.length && (
              <div className="note-item">
                <svg
                  className="od-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {ICON_TARGET}
                </svg>
                <p>Loading findings from the anti-strat engine…</p>
              </div>
            )}
          </div>
        </article>

        {/* round win-probability model - server-computed, regenerates as
            soon as new rounds land in the archive */}
        <article className="card model-band">
          <div className="card-head">
            <h3>Model read</h3>
            <span className="tag accent">
              {mlInsights
                ? `logistic regression · ${
                    mlInsights.model?.auc != null
                      ? `AUC ${mlInsights.model.auc.toFixed(3)}`
                      : "…"
                  }`
                : "reading rounds…"}
            </span>
          </div>
          {mlInsights?.facts?.length ? (
            <div className="model-facts">
              {mlInsights.facts.map((f) => (
                <div className="model-fact" key={f.key}>
                  <span className="model-fact-label">{f.label}</span>
                  <strong className="model-fact-value">{f.value}</strong>
                  <span className="muted">{f.detail}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">
              {mlInsights
                ? "The model is still fitting the round archive — figures appear as soon as the first pass lands."
                : "Reading the round archive…"}
            </p>
          )}
          <p className="muted model-foot">
            Recomputed from{" "}
            {mlInsights?.rounds ? mlInsights.rounds.toLocaleString() : "—"}{" "}
            Cloud9 rounds whenever new data arrives. In the workspace, the{" "}
            <strong>Model</strong> panel reads this same model one round at a
            time.
          </p>
        </article>
      </div>
    </section>
  );
};

function isLatestC9(m: Match): boolean {
  return /cloud9/i.test(m.team1_name || "") || /cloud9/i.test(m.team2_name || "");
}

export default OverviewView;
