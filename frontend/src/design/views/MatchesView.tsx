import React, { useState } from "react";
import { relDate, titleCase } from "../data";
import { ViewProps } from "./props";

type ResultFilter = "all" | "win" | "loss";

const MatchesView: React.FC<ViewProps> = ({ data, query, onOpen }) => {
  const [filter, setFilter] = useState<ResultFilter>("all");
  const q = query.trim().toLowerCase();

  const rows = data.recentAll.filter((m) => {
    // W/L is from team 1's side of the scoreline, matching the score cell
    const side: ResultFilter | null =
      m.winner_team_id == null
        ? null
        : String(m.winner_team_id) === String(m.team1_id)
        ? "win"
        : "loss";
    const okFilter = filter === "all" || side === filter;
    if (!okFilter) return false;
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
  });

  return (
    <section className="view" data-view="matches" aria-label="Match history">
      <div className="view-head rv">
        <div>
          <h2>Series results</h2>
          <p className="muted">Every series this stage, with map-level detail.</p>
        </div>
        <div className="seg" role="group" aria-label="Filter matches">
          {(
            [
              ["all", "All"],
              ["win", "Wins"],
              ["loss", "Losses"],
            ] as [ResultFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              className={"seg-btn" + (filter === key ? " is-active" : "")}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="match-stack rv">
        {rows.map((m) => {
          const t1won = String(m.winner_team_id) === String(m.team1_id);
          const decided = m.winner_team_id != null;
          return (
            <button
              className="match-row"
              type="button"
              key={m.match_id}
              onClick={() => onOpen({ kind: "match", matchId: m.match_id })}
            >
              <span className={"result " + (decided ? (t1won ? "w" : "l") : "")}>
                {decided ? (t1won ? "W" : "L") : "–"}
              </span>
              <span className="match-main">
                <strong>
                  {m.team1_name ?? "Team 1"} vs {m.team2_name ?? "Team 2"}
                </strong>
                <span>
                  {[m.tournament, m.stage, relDate(m.scheduled_start)]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="match-maps hide-sm">
                {(m.maps ?? []).length
                  ? m.maps!.map(titleCase).join(" · ")
                  : "—"}
              </span>
              <span className="match-score num">
                {m.team1_score}–{m.team2_score}
              </span>
              <svg
                className="od-icon match-chevron"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m9 6 6 6-6 6" />
              </svg>
            </button>
          );
        })}
      </div>
      {!rows.length && (
        <div className="empty-note">
          <strong>No matches match this view</strong>
          <span>Try a different filter result or clear the search field.</span>
        </div>
      )}
    </section>
  );
};

export default MatchesView;
