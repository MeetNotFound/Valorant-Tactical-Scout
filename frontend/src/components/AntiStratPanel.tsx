import React from "react";
import { AntiStratFinding } from "@/lib/api";

interface AntiStratPanelProps {
  open: boolean;
  onClose: () => void;
  team: string;
  teams: string[];
  /** true while a match is focused: only that match's two sides are offered */
  scoped?: boolean;
  onTeamChange: (team: string) => void;
  findings: AntiStratFinding[];
  loading: boolean;
}

const SEV: Record<string, { ring: string; badge: string; label: string }> = {
  warn: { ring: "border-red-500/60", badge: "bg-red-500/20 text-red-300", label: "EXPLOIT" },
  good: { ring: "border-emerald-600/50", badge: "bg-emerald-500/20 text-emerald-300", label: "HOLD" },
  info: { ring: "border-gray-700", badge: "bg-slate-500/20 text-slate-300", label: "NOTE" },
};

const selectCls =
  "bg-gray-800 text-white rounded px-2 py-1 border border-gray-600 focus:ring-2 focus:ring-blue-500 text-sm";

const AntiStratPanel: React.FC<AntiStratPanelProps> = ({
  open,
  onClose,
  team,
  teams,
  scoped,
  onTeamChange,
  findings,
  loading,
}) => {
  if (!open) return null;
  return (
    <div className="absolute top-64 left-6 w-80 z-40 bg-black/85 backdrop-blur-md rounded-xl border border-gray-700 shadow-2xl overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-700">
        <h3 className="text-xs font-bold text-purple-400 uppercase tracking-wider">
          🧠 Anti-Strat
          {scoped && (
            <span className="ml-2 text-gray-500 normal-case tracking-normal">
              focused match
            </span>
          )}
        </h3>
        <div className="flex items-center gap-2">
          <select
            value={team}
            onChange={(e) => onTeamChange(e.target.value)}
            className={selectCls}
            title={scoped ? "Side of the focused match to analyse" : "Team to analyse"}
          >
            {!scoped && <option value="all">All teams</option>}
            {teams.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white text-sm px-1"
            title="Close"
          >
            ✕
          </button>
        </div>
      </div>
      <div className="p-3 space-y-2 max-h-[46vh] overflow-y-auto">
        {loading && (
          <div className="text-xs text-gray-400 py-2">Crunching rounds...</div>
        )}
        {!loading &&
          findings.map((f) => {
            const sev = SEV[f.severity] || SEV.info;
            return (
              <div
                key={f.key}
                className={`rounded-lg border ${sev.ring} bg-black/40 p-2.5`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-sm font-semibold text-gray-100">
                    {f.title}
                  </span>
                  <span
                    className={`text-[9px] font-bold tracking-wider px-1.5 py-0.5 rounded ${sev.badge}`}
                  >
                    {sev.label}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-gray-400">{f.detail}</p>
              </div>
            );
          })}
        {!loading && findings.length === 0 && (
          <div className="text-xs text-gray-500">
            {scoped
              ? "No findings for this side of the focused match."
              : "No findings yet - pick a team or wait for the ETL."}
          </div>
        )}
      </div>
    </div>
  );
};

export default AntiStratPanel;
