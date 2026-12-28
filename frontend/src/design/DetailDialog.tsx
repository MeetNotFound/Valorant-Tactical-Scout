import React, { useEffect, useRef, useState } from "react";
import {
  getAntiStrat,
  getCompare,
  getMatch,
  getPlayerCareer,
  CompareOut,
  MapStat,
  MatchDetail,
  PlayerCareer,
} from "@/lib/api";
import {
  agentRole,
  c9Result,
  compact,
  initials,
  isC9Row,
  opponentOf,
  pct,
  relDate,
  ShellData,
  teamMono,
  titleCase,
} from "./data";
import { mapImage, playerPhoto, teamLogo } from "@/lib/images";
import MonoPlate from "./MonoPlate";

export type DialogRequest =
  | { kind: "scout" }
  | { kind: "player"; playerId: string; name?: string | null }
  | { kind: "match"; matchId: number }
  | { kind: "map"; stat: MapStat };

interface Props {
  req: DialogRequest | null;
  data: ShellData;
  onClose: () => void;
  onEnterWorkspace: (focus: { match?: number; map?: string }) => void;
}

const CHECK = (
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
);

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="dlg-stat">
      <span className="eyebrow">{label}</span>
      <span className="dlg-strong num">{value}</span>
    </div>
  );
}

const DetailDialog: React.FC<Props> = ({
  req,
  data,
  onClose,
  onEnterWorkspace,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [body, setBody] = useState<{
    loading: boolean;
    error: string | null;
    node: React.ReactNode | null;
    title: string;
    eyebrow: string;
  }>({ loading: false, error: null, node: null, title: "", eyebrow: "" });

  // latest data without re-triggering the body effect on every keystroke
  const dataRef = useRef(data);
  dataRef.current = data;

  // open/close the native modal in step with the requested dialog
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (req && !el.open) el.showModal();
    if (!req && el.open) el.close();
  }, [req]);

  // fetch + render the requested body
  useEffect(() => {
    if (!req) {
      setBody({ loading: false, error: null, node: null, title: "", eyebrow: "" });
      return;
    }
    let alive = true;
    setBody({ loading: true, error: null, node: null, title: "", eyebrow: "" });

    const build = async (): Promise<{
      title: string;
      eyebrow: string;
      node: React.ReactNode;
    }> => {
      const d = dataRef.current;

      if (req.kind === "map") {
        const s = req.stat;
        const atk = s.atk_win_rate;
        const def = s.def_win_rate;
        const best = (atk ?? 0) >= (def ?? 0) ? "Attack" : "Defense";
        return {
          eyebrow: "Map breakdown",
          title: titleCase(s.name),
          node: (
            <>
              <div className="dlg-hero">
                <div className="dlg-hero-main">
                  <MonoPlate
                    className="map-glyph"
                    letters={titleCase(s.name).slice(0, 2)}
                    src={mapImage(s.map_id)}
                    fit="contain"
                  />
                  <div>
                    <p className="eyebrow">Map</p>
                    <h3>{titleCase(s.name)}</h3>
                    <p className="muted">{s.games} maps played</p>
                  </div>
                </div>
                <div className="dlg-prob">
                  <span className="num">{pct(atk)}</span>
                  <span className="muted">atk win</span>
                </div>
              </div>
              <div className="dlg-section">
                <p className="eyebrow">Side splits</p>
                <div className="dlg-sides">
                  <div className="dlg-side">
                    <span>Attack</span>
                    <span className="bar">
                      <span style={{ width: `${Math.round((atk ?? 0) * 100)}%` }} />
                    </span>
                    <span className="num">{pct(atk)}</span>
                  </div>
                  <div className="dlg-side">
                    <span>Defense</span>
                    <span className="bar">
                      <span style={{ width: `${Math.round((def ?? 0) * 100)}%` }} />
                    </span>
                    <span className="num">{pct(def)}</span>
                  </div>
                </div>
              </div>
              <div className="dlg-grid">
                <Stat label="Atk win" value={pct(atk)} />
                <Stat label="Best side" value={best} />
                <Stat label="Rounds" value={compact(s.rounds)} />
              </div>
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => onEnterWorkspace({ map: titleCase(s.map_id) })}
              >
                Open 3D workspace
              </button>
              <p className="dlg-note">
                {s.games} maps played and {s.rounds.toLocaleString()} decided rounds
                across the whole dataset — the map's natural lean, not scoped
                to one team.
              </p>
            </>
          ),
        };
      }

      if (req.kind === "player") {
        const c: PlayerCareer = await getPlayerCareer(req.playerId);
        const top = c.by_agent[0];
        const role = agentRole(top?.agent_id ?? top?.name);
        const bestMap = c.by_map[0];
        return {
          eyebrow: "Player profile",
          title: c.name || req.playerId,
          node: (
            <>
              <div className="dlg-hero">
                <div className="dlg-hero-main">
                  <MonoPlate
                    className="mono-av lg"
                    letters={initials(c.name)}
                    src={playerPhoto(req.playerId)}
                  />
                  <div>
                    <p className="eyebrow">
                      {c.team || "team n/a"} · {c.games} games
                    </p>
                    <h3>{c.name || req.playerId}</h3>
                  </div>
                </div>
              </div>
              {/* role + top agent: their own large plates, the eyebrow size
                  they used to share was far too small beside the stat cells */}
              <div className="dlg-identity">
                <div className="dlg-id">
                  <span className="eyebrow">Role</span>
                  <strong title={role}>{role}</strong>
                </div>
                <div className="dlg-id">
                  <span className="eyebrow">Top agent</span>
                  <strong title={top?.name ? titleCase(top.name) : ""}>
                    {top?.name ? titleCase(top.name) : "—"}
                  </strong>
                </div>
              </div>
              <div className="dlg-grid four">
                <Stat label="Win rate" value={pct(c.win_rate)} />
                <Stat
                  label="K/D"
                  value={c.kd != null ? c.kd.toFixed(2) : "—"}
                />
                <Stat
                  label="KDA"
                  value={c.kda != null ? c.kda.toFixed(2) : "—"}
                />
                <Stat label="Games" value={String(c.games)} />
              </div>
              <p className="dlg-note">
                {c.kills.toLocaleString()} kills ·{" "}
                {c.deaths.toLocaleString()} deaths across{" "}
                {c.rounds.toLocaleString()} rounds
                {bestMap
                  ? ` · strongest map ${titleCase(bestMap.map_id)} (${pct(
                      bestMap.win_rate
                    )} over ${bestMap.games})`
                  : ""}
                .
              </p>
            </>
          ),
        };
      }

      if (req.kind === "match") {
        const m: MatchDetail = await getMatch(req.matchId);
        const t1won =
          m.winner_team_id != null &&
          String(m.winner_team_id) === String(m.team1_id);
        const winner = t1won ? m.team1_name : m.team2_name;
        const rounds = m.games.reduce((n, g) => n + (g.round_count || 0), 0);
        return {
          eyebrow: "Match detail",
          title: `${m.team1_name ?? "Team 1"} vs ${m.team2_name ?? "Team 2"}`,
          node: (
            <>
              <div className="dlg-hero">
                <span className={"result big " + (t1won ? "w" : "l")}>
                  {t1won ? "W" : "L"}
                </span>
                <div>
                  <p className="eyebrow">
                    {[m.tournament, m.stage, relDate(m.scheduled_start)]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <h3>
                    {m.team1_name ?? "Team 1"} vs {m.team2_name ?? "Team 2"}
                  </h3>
                </div>
                <span className="dlg-score num">
                  {m.team1_score}–{m.team2_score}
                </span>
              </div>
              <div className="dlg-section">
                <p className="eyebrow">Maps</p>
                <div className="dlg-maps">
                  {m.games.map((g) => (
                    <div className="dlg-map-row" key={g.game_id}>
                      <span className="map-label">{titleCase(g.map_id)}</span>
                      <span className="dlg-result-chip">
                        {g.round_count} rounds
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="dlg-grid">
                <Stat
                  label="Score"
                  value={`${m.team1_score}–${m.team2_score}`}
                />
                <Stat label="Winner" value={winner ?? "—"} />
                <Stat label="Maps" value={String(m.games.length)} />
              </div>
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => onEnterWorkspace({ match: m.match_id })}
              >
                Open in 3D workspace
              </button>
              <p className="dlg-note">
                {rounds.toLocaleString()} rounds played in this series ·{" "}
                {relDate(m.scheduled_start)}.
              </p>
            </>
          ),
        };
      }

      // kind === "scout": latest Cloud9 series + H2H + team-scoped findings
      const latest = d.c9[0] ?? d.recentAll[0];
      const opp = latest ? opponentOf(latest) : null;
      const w = d.c9.filter((m) => c9Result(m) === "W").length;
      const l = d.c9.filter((m) => c9Result(m) === "L").length;
      const rate = w + l > 0 ? w / (w + l) : null;

      let compare: CompareOut | null = null;
      let findings = d.notes?.findings ?? [];
      if (opp) {
        const [cmp, anti] = await Promise.allSettled([
          getCompare("Cloud9", opp),
          getAntiStrat(opp),
        ]);
        if (cmp.status === "fulfilled") compare = cmp.value;
        if (anti.status === "fulfilled" && anti.value.findings.length) {
          findings = anti.value.findings;
        }
      }

      return {
        eyebrow: "Scouting report",
        title: opp || "Dataset read",
        node: (
          <>
            <div className="dlg-hero">
              <div className="dlg-hero-main">
                <MonoPlate
                  className="dlg-vs-mono"
                  letters={teamMono(opp)}
                  src={teamLogo(opp)}
                  fit="contain"
                />
                <div>
                  <p className="eyebrow">Next opponent</p>
                  <h3>{opp || "No opponent"}</h3>
                  <p className="muted">
                    {latest
                      ? [latest.tournament, latest.stage]
                          .filter(Boolean)
                          .join(" · ")
                      : "No matches yet"}
                  </p>
                </div>
              </div>
              <div className="dlg-prob">
                <span className="num">{pct(rate)}</span>
                <span className="muted">C9 win rate</span>
              </div>
            </div>
            <div className="dlg-grid">
              <Stat
                label="Series H2H"
                value={
                  compare && compare.series_played
                    ? `${compare.series_a_wins}–${compare.series_b_wins}`
                    : "—"
                }
              />
              <Stat
                label="Maps H2H"
                value={
                  compare && compare.series_played
                    ? `${compare.maps_a_wins}–${compare.maps_b_wins}`
                    : "—"
                }
              />
              <Stat label="C9 record" value={`${w}–${l}`} />
            </div>
            <div className="dlg-section">
              <p className="eyebrow">Focus points</p>
              <ul className="dlg-points">
                {findings.slice(0, 4).map((f) => (
                  <li key={f.key}>
                    {CHECK}
                    <span>
                      <strong>{f.title}.</strong> {f.detail}
                    </span>
                  </li>
                ))}
                {!findings.length && (
                  <li>
                    {CHECK}
                    <span>
                      No team-specific findings yet — the anti-strat engine
                      needs more series against this opponent.
                    </span>
                  </li>
                )}
              </ul>
            </div>
            <p className="dlg-note">
              Head-to-head from {compare?.series_played ?? 0} shared series ·
              findings from {d.evidence?.total_matches_analyzed ?? 0} analyzed
              matches.
            </p>
          </>
        ),
      };
    };

    build()
      .then((r) => {
        if (alive) setBody({ loading: false, error: null, ...r });
      })
      .catch((e) => {
        if (alive)
          setBody({
            loading: false,
            error: String(e?.message || e),
            node: null,
            title: "",
            eyebrow: "",
          });
      });

    return () => {
      alive = false;
    };
    // data is read through dataRef; re-run only when the request changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req]);

  return (
    <dialog
      className="dialog od-root"
      ref={dialogRef}
      aria-labelledby="dialogTitle"
      onClose={() => onClose()}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="dialog-head">
        <div>
          <p className="eyebrow" id="dialogEyebrow">
            {body.eyebrow || (req ? "…" : "")}
          </p>
          <h2 id="dialogTitle">{body.title || "…"}</h2>
        </div>
        <button
          className="icon-btn"
          type="button"
          aria-label="Close dialog"
          onClick={onClose}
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
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <div className="dialog-body">
        {body.loading && (
          <p className="dlg-note" style={{ marginTop: 0 }}>
            Loading…
          </p>
        )}
        {body.error && (
          <p className="dlg-note" style={{ marginTop: 0 }}>
            Could not load this entry ({body.error}).
          </p>
        )}
        {body.node}
      </div>
    </dialog>
  );
};

export default DetailDialog;
