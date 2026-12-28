import React, { useMemo, useState } from "react";
import { PlayerStat } from "@/lib/api";
import { playerPhoto, teamLogo } from "@/lib/images";
import { agentRole, initials, pct, titleCase } from "../data";
import MonoPlate from "../MonoPlate";
import { ViewProps } from "./props";

type SortKey = "win_rate" | "kd" | "adr";
/** All = one flat roster; Teams = pick a side and see only its participants */
type GroupKey = "all" | "teams";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "win_rate", label: "Win%" },
  { key: "kd", label: "K/D" },
  { key: "adr", label: "ADR" },
];

const GROUPS: { key: GroupKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "teams", label: "Teams" },
];

function sortValue(p: PlayerStat, key: SortKey): number {
  const v = key === "win_rate" ? p.win_rate : key === "kd" ? p.kd : p.adr;
  return v ?? Number.NEGATIVE_INFINITY;
}

const PlayersView: React.FC<ViewProps> = ({ data, query, onOpen }) => {
  const [sortKey, setSortKey] = useState<SortKey>("win_rate");
  const [group, setGroup] = useState<GroupKey>("all");
  const [teamPick, setTeamPick] = useState<string | null>(null);
  const q = query.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      data.playersAll.filter((p) => {
        if (!q) return true;
        const hay = [
          p.name,
          p.team,
          p.role,
          p.top_agent,
          p.top_agent_id,
          ...(p.teams ?? []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      }),
    [data.playersAll, q]
  );

  /** sides in the current result set, biggest roster first */
  const teams = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of filtered) {
      const t = (p.team || "").trim();
      if (!t) continue;
      counts.set(t, (counts.get(t) || 0) + 1);
    }
    return Array.from(counts, ([name, n]) => ({ name, n })).sort(
      (a, b) => b.n - a.n || a.name.localeCompare(b.name)
    );
  }, [filtered]);

  // the pick survives as long as that team is still in the result set,
  // otherwise fall back to the biggest roster so the view is never empty
  const activeTeam =
    group === "teams"
      ? teamPick && teams.some((t) => t.name === teamPick)
        ? teamPick
        : teams[0]?.name ?? null
      : null;

  const rows = filtered
    .filter((p) => (activeTeam ? p.team === activeTeam : true))
    .slice()
    .sort((a, b) => sortValue(b, sortKey) - sortValue(a, sortKey));

  const rank = (i: number) => String(i + 1).padStart(2, "0");

  /** every side the player turned out for, most games first */
  const teamLine = (p: PlayerStat) => {
    const list = (p.teams ?? []).filter(Boolean);
    if (list.length) return list.join(" · ");
    return p.team || "—";
  };

  return (
    <section className="view" data-view="players" aria-label="Roster performance">
      <div className="view-head rv">
        <div>
          <h2>Roster performance</h2>
          <p className="muted">
            {activeTeam
              ? `${rows.length} players · ${activeTeam}`
              : "Per-player output across every game."}
          </p>
        </div>
        <div className="view-head-tools">
          <div className="seg" role="group" aria-label="Group players">
            {GROUPS.map((g) => (
              <button
                key={g.key}
                className={"seg-btn" + (group === g.key ? " is-active" : "")}
                type="button"
                aria-pressed={group === g.key}
                onClick={() => setGroup(g.key)}
              >
                {g.label}
              </button>
            ))}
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
      </div>
      <div className="card table-card">
        {group === "teams" && (
          <div
            className="team-rail"
            role="group"
            aria-label="Filter players by team"
          >
            {teams.map((t) => (
              <button
                key={t.name}
                className={"team-chip" + (t.name === activeTeam ? " is-active" : "")}
                type="button"
                aria-pressed={t.name === activeTeam}
                onClick={() => setTeamPick(t.name)}
                title={`${t.n} player${t.n === 1 ? "" : "s"} on ${t.name}`}
              >
                {teamLogo(t.name) && (
                  <img
                    className="team-ico"
                    src={teamLogo(t.name)!}
                    alt=""
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                )}
                <span>{t.name}</span>
                <span className="team-chip-n">{t.n}</span>
              </button>
            ))}
            {!teams.length && (
              <span className="team-rail-empty">No teams in this search</span>
            )}
          </div>
        )}
        <div className="table-head" aria-hidden="true">
          <span>#</span>
          <span>Player</span>
          <span className="hide-sm">Teams</span>
          <span className="hide-sm">Role</span>
          <span className="hide-sm">Top agent</span>
          <span className="th-num">Win%</span>
          <span className="th-num">K/D</span>
          <span className="th-num hide-sm">ADR</span>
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
              <span className="cell hide-sm" title={teamLine(p)}>
                {teamLine(p)}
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
