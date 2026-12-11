import React, { useEffect, useState } from "react";
import { PlayerCareer, getPlayerCareer } from "@/lib/api";
import { SkeletonRows, SkeletonStats } from "./Skeleton";
import { toast } from "./Toast";

interface CareerPanelProps {
  open: boolean;
  onClose: () => void;
  /** player to profile ("" = none) */
  playerId: string;
}

const pct = (v?: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

const Cell: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-lg bg-black/40 border border-gray-800 px-2.5 py-2">
    <div className="text-[10px] uppercase tracking-wider text-gray-500">
      {label}
    </div>
    <div className="text-base font-semibold text-gray-100 leading-tight">
      {value}
    </div>
  </div>
);

/**
 * Player career page: totals (K/D/A, HS%, opening duels), per-map and
 * per-agent splits, plus the recent game log. Opened from the FilterBar's
 * player picker ("Career" button).
 */
const CareerPanel: React.FC<CareerPanelProps> = ({ open, onClose, playerId }) => {
  const [career, setCareer] = useState<PlayerCareer | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !playerId) {
      setCareer(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setCareer(null);
    getPlayerCareer(playerId)
      .then((c) => {
        if (!cancelled) setCareer(c);
      })
      .catch((err) => {
        if (!cancelled) toast.fromError("Career load failed", err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, playerId]);

  if (!open || !playerId) return null;

  return (
    <div className="absolute top-16 left-6 z-40 w-[400px] max-w-[calc(100vw-2rem)] bg-black/88 backdrop-blur-md rounded-xl border border-gray-700 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100vh-7.5rem)]">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-700">
        <h3 className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
          🧑‍🚀 Career
          {career?.name && (
            <span className="ml-2 text-gray-200 normal-case tracking-normal text-sm">
              {career.name}
            </span>
          )}
        </h3>
        <button
          onClick={onClose}
          className="text-gray-400 hover:text-white text-sm px-1"
          title="Close"
        >
          ✕
        </button>
      </div>

      <div className="p-3 overflow-y-auto space-y-3">
        {loading && <SkeletonStats items={6} />}
        {loading && <SkeletonRows rows={4} />}

        {career && (
          <>
            <div className="text-[11px] text-gray-500">
              {career.team || "—"} · {career.games} games · {career.rounds}{" "}
              rounds · {career.wins}W–{career.losses}L (
              {pct(career.win_rate)})
            </div>

            <div className="grid grid-cols-4 gap-2">
              <Cell label="K/D/A" value={`${career.kills}/${career.deaths}/${career.assists}`} />
              <Cell label="K/D" value={String(career.kd ?? "—")} />
              <Cell label="KDA" value={String(career.kda ?? "—")} />
              <Cell label="HS%" value={pct(career.hs_rate)} />
            </div>
            <div className="grid grid-cols-4 gap-2">
              <Cell label="Dmg/game" value={String(career.avg_damage ?? "—")} />
              <Cell label="Multikill rds" value={String(career.multikills)} />
              <Cell label="First bloods" value={String(career.first_bloods)} />
              <Cell
                label="FB deaths"
                value={String(career.first_blood_deaths)}
              />
            </div>

            {career.by_agent.length > 0 && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold mb-1">
                  By agent
                </div>
                <div className="space-y-1">
                  {career.by_agent.slice(0, 6).map((a) => (
                    <div
                      key={a.agent_id}
                      className="flex items-center justify-between text-xs py-0.5 border-b border-gray-800/70"
                    >
                      <span className="capitalize truncate text-gray-300">
                        {a.name || a.agent_id}
                      </span>
                      <span className="font-mono text-gray-400 shrink-0 ml-2">
                        {a.games}G · {pct(a.win_rate)} · {a.kd ?? "—"} K/D
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {career.by_map.length > 0 && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold mb-1">
                  By map
                </div>
                <div className="space-y-1">
                  {career.by_map.slice(0, 6).map((m) => (
                    <div
                      key={m.map_id}
                      className="flex items-center justify-between text-xs py-0.5 border-b border-gray-800/70"
                    >
                      <span className="capitalize truncate text-gray-300">
                        {m.map_id}
                      </span>
                      <span className="font-mono text-gray-400 shrink-0 ml-2">
                        {m.games}G · {pct(m.win_rate)} · {m.kd ?? "—"} K/D
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {career.recent_games.length > 0 && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-gray-500 font-bold mb-1">
                  Recent games
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-gray-600 text-[10px] uppercase">
                      <th className="text-left py-1">Opponent</th>
                      <th className="text-left">Map</th>
                      <th className="text-right">K–D–A</th>
                      <th className="text-right">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {career.recent_games.map((g) => (
                      <tr
                        key={g.game_id}
                        className="border-t border-gray-800 text-gray-400"
                      >
                        <td className="py-1 truncate max-w-[130px]" title={g.opponent || ""}>
                          {g.opponent || "—"}
                          {g.tournament ? (
                            <span className="text-gray-600"> · {g.tournament}</span>
                          ) : null}
                        </td>
                        <td className="capitalize">{g.map_id || "—"}</td>
                        <td className="text-right font-mono">
                          {g.kills}–{g.deaths}–{g.assists}
                        </td>
                        <td
                          className={`text-right font-semibold ${
                            g.won === true
                              ? "text-emerald-400"
                              : g.won === false
                                ? "text-rose-400"
                                : "text-gray-500"
                          }`}
                        >
                          {g.won === true ? "W" : g.won === false ? "L" : "–"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default CareerPanel;
