import React, { useEffect, useState } from "react";
import { getRoundML, MLScope, RoundML } from "@/lib/api";

interface MLPanelProps {
  open: boolean;
  onClose: () => void;
  /** same map/round/match triple the timeline answers from */
  scope: MLScope;
}

/** Diverging bar: red pushes P(attacker) up, ink pushes it down. The centre
 * line is "no effect", so the tallest bar is the round's headline cause. */
const ContributionRow: React.FC<{
  label: string;
  pp: number;
  value: number;
  max: number;
}> = ({ label, pp, value, max }) => {
  const w = Math.min(50, (Math.abs(pp) / Math.max(max, 0.01)) * 50);
  const up = pp >= 0;
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="w-[132px] shrink-0 truncate font-mono" title={label}>
        {label}
      </span>
      <div className="relative flex-1 h-3 bg-black/10" aria-hidden>
        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-gray-600" />
        <span
          className={`absolute top-0 bottom-0 ${up ? "left-1/2 bg-red-500" : "right-1/2 bg-black"}`}
          style={{ width: `${w}%` }}
        />
      </div>
      <span
        className={`w-14 shrink-0 text-right font-mono tabular-nums ${up ? "text-red-500" : "text-gray-300"}`}
        title={up ? "points toward an attacker round" : "points toward a defender round"}
      >
        {up ? "+" : ""}
        {pp.toFixed(1)}
      </span>
      <span className="w-16 shrink-0 text-right font-mono text-gray-500 tabular-nums truncate">
        {Math.abs(value) >= 1000
          ? `${Math.round(value / 100) / 10}k`
          : Math.round(value)}
      </span>
    </div>
  );
};

const MLPanel: React.FC<MLPanelProps> = ({ open, onClose, scope }) => {
  const [data, setData] = useState<RoundML | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { map_id, round_number, match_id } = scope;

  useEffect(() => {
    if (!open || !round_number) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getRoundML({ map_id, round_number, match_id })
      .then((ml) => {
        if (cancelled) return;
        setData(ml);
        if (!ml.ready) setError(ml.reason ?? "Model still training");
      })
      .catch((err) => {
        if (cancelled) return;
        setData(null);
        setError(err?.response?.data?.detail ?? "No model output for this round");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, map_id, round_number, match_id]);

  if (!open) return null;

  const p = data?.p_attacker;
  const contribs = data?.contributions ?? [];
  const maxPp = Math.max(...contribs.map((c) => Math.abs(c.pp)), 0.01);
  const misses =
    data?.counterfactuals?.filter((c) => Math.abs(c.delta_pp) >= 5) ?? [];

  return (
    <div className="absolute bottom-6 left-6 z-40 w-[400px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-12rem)] bg-black/85 backdrop-blur-md rounded-xl border border-gray-700 shadow-2xl overflow-hidden flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-700">
        <h3 className="text-xs font-bold text-blue-400 uppercase tracking-wider">
          ⬡ Round model
          {round_number != null && (
            <span className="ml-2 text-gray-500 normal-case tracking-normal">
              round {round_number} · {map_id ?? "map"}
            </span>
          )}
        </h3>
        <div className="flex items-center gap-2">
          {data?.auc != null && (
            <span
              className="text-[9px] font-mono text-gray-500"
              title={`Holdout AUC on ${data.n_samples?.toLocaleString()} rounds`}
            >
              AUC {data.auc.toFixed(3)}
            </span>
          )}
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white text-sm px-1"
            title="Close"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="p-3 space-y-3 overflow-y-auto">
        {loading && (
          <div className="text-xs text-gray-400 py-1">Reading the round…</div>
        )}
        {!loading && error && (
          <div className="text-xs text-gray-400 py-1">
            {error}. Predictions appear once the model finishes its first fit.
          </div>
        )}

        {!loading && !error && data && p != null && (
          <>
            {/* headline: the model's read of the round */}
            <div>
              <div className="flex items-baseline justify-between mb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                  P(attacker wins)
                </span>
                <span className="font-mono text-sm tabular-nums">
                  {(p * 100).toFixed(0)}% / {((1 - p) * 100).toFixed(0)}%
                </span>
              </div>
              <div
                className="relative h-4 bg-black/40 border border-gray-700"
                role="img"
                aria-label={`Attacker ${(p * 100).toFixed(0)} percent, defender ${((1 - p) * 100).toFixed(0)} percent`}
              >
                <div
                  className="absolute left-0 top-0 bottom-0 bg-red-500"
                  style={{ width: `${p * 100}%` }}
                />
                <span className="absolute left-1/2 top-0 bottom-0 w-px bg-white/70" />
              </div>
              <div className="flex justify-between mt-1 text-[9px] font-mono text-gray-500">
                <span>
                  ATTACK {data.attacker_team_id ?? "—"}
                  {data.winner_team_id &&
                    data.winner_team_id === data.attacker_team_id &&
                    " · won"}
                </span>
                <span>
                  {data.winner_team_id &&
                    data.winner_team_id !== data.attacker_team_id &&
                    "DEFEND won · "}
                  DEFEND {data.defender_team_id ?? "—"}
                </span>
              </div>
            </div>

            {/* what moved it */}
            {contribs.length > 0 && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">
                  What moved it · percentage points
                </p>
                <div className="space-y-1">
                  {contribs.map((c) => (
                    <ContributionRow
                      key={c.key}
                      label={c.label}
                      pp={c.pp}
                      value={c.value}
                      max={maxPp}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* counterfactuals */}
            {misses.length > 0 && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">
                  What if it had gone differently
                </p>
                <div className="border border-gray-700 divide-y divide-gray-700">
                  {misses.map((c) => (
                    <div
                      key={c.key}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 text-[11px]"
                    >
                      <span className="truncate" title={c.label}>
                        {c.label}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {(c.p * 100).toFixed(0)}%
                        <span
                          className={`ml-1.5 ${c.delta_pp >= 0 ? "text-red-500" : "text-gray-300"}`}
                        >
                          {c.delta_pp >= 0 ? "+" : ""}
                          {c.delta_pp.toFixed(1)}pp
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* model card */}
            <p className="text-[9px] font-mono text-gray-500 leading-relaxed">
              Logistic regression on {data.n_samples?.toLocaleString()} rounds ·
              features: economy gap, net worth, first blood, plant, round
              number, map · retrained when new rounds land
            </p>
          </>
        )}
      </div>
    </div>
  );
};

export default MLPanel;
