import React, { useState } from "react";
import { PlayerStat } from "@/lib/api";
import { playerPhoto, teamLogo } from "@/lib/images";
import { agentRole, initials, pct, titleCase } from "../data";
import MonoPlate from "../MonoPlate";
import { ViewProps } from "./props";

type SortKey = "win_rate" | "kd" | "adr";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "win_rate", label: "Win%" },
  { key: "kd", label: "K/D" },
  { key: "adr", label: "ADR" },
];

function sortValue(p: PlayerStat, key: SortKey): number {
  const v = key === "win_rate" ? p.win_rate : key === "kd" ? p.kd : p.adr;
  return v ?? Number.NEGATIVE_INFINITY;
}

const PlayersView: React.FC<ViewProps> = ({ data, query, onOpen }) => {
  const [sortKey, setSortKey] = useState<SortKey>("win_rate");
  const q = query.trim().toLowerCase();

  const rows = data.playersAll
    .filter((p) => {
      if (!q) return true;
      const hay = [
        p.name,
        p.team,
        p.role,
        p.top_agent,
        p.top_agent_id,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    })
    .slice()
    .sort((a, b) => sortValue(b, sortKey) - sortValue(a, sortKey));

  const rank = (i: number) => String(i + 1).padStart(2, "0");

  return (
    <section className="view" data-view="players" aria-label="Roster performance">
      <div className="view-head rv">
        <div>
          <h2>Roster performance</h2>
          <p className="muted">
            Per-player output across every game.
          </p>
        </div>
        <div className="seg" role="group" aria-label="Sort players">
          {SORTS.map((s) => (
            <button
              key={s.key}
              className={"seg-btn" + (sortKey === s.key ? " is-active" : "")}
              type="button"
              aria-pressed={sortKey === s.key}
              onClick={() => setSortKey(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="card table-card">
        <div className="table-head" aria-hidden="true">
          <span>#</span>
          <span>Player</span>
          <span className="hide-sm">Role</span>
          <span className="hide-sm">Top agent</span>
          <span>Win%</span>
          <span>K/D</span>
          <span className="hide-sm">ADR</span>
        </div>
        <div className="player-rows rv">
          {rows.map((p, i) => (
            <button
              className="player-row"
              type="button"
              key={p.player_id}
              onClick={() =>
                onOpen({ kind: "player", playerId: p.player_id, name: p.name })
              }
            >
              <span className="rank">{rank(i)}</span>
              <span className="player-id">
                <MonoPlate
                  className="mono-av"
                  letters={initials(p.name)}
                  src={playerPhoto(p.player_id)}
                />
                <span className="player-name">
                  <strong>{p.name || p.player_id}</strong>
                  <span className="player-sub">
                    {teamLogo(p.team) && (
                      <img
                        className="team-ico"
                        src={teamLogo(p.team)!}
                        alt=""
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    )}
                    {p.team || "—"}
                  </span>
                </span>
              </span>
              <span className="cell hide-sm">
                {agentRole(p.top_agent_id ?? p.top_agent)}
              </span>
              <span className="cell hide-sm">
                <span className="agent-chip">
                  {p.top_agent ? titleCase(p.top_agent) : "—"}
                </span>
              </span>
              <span className="cell num">{pct(p.win_rate)}</span>
              <span className="cell num">
                {p.kd != null ? p.kd.toFixed(2) : "—"}
              </span>
              <span className="cell num hide-sm">
                {p.adr != null ? p.adr.toFixed(0) : "—"}
              </span>
            </button>
          ))}
        </div>
        {!rows.length && (
          <div className="empty-note">
            <strong>No players match your search</strong>
            <span>Try a handle, team, role, or agent name.</span>
          </div>
        )}
      </div>
    </section>
  );
};

export default PlayersView;
