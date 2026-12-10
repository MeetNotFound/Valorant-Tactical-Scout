import React from "react";

interface OperatorPanelProps {
  profile: any;
}

/**
 * Operator Tendency Profiler: buy rate over rounds actually played, hold
 * positions clustered into 500-unit zones with aggression scores, and the
 * top-5 preferred angles - every number traceable to GRID rows.
 */
const OperatorPanel: React.FC<OperatorPanelProps> = ({ profile }) => {
  if (!profile) return null;

  const buyPct = (profile.operator_buy_rate * 100).toFixed(0);
  const angles: any[] = profile.preferred_angles ?? [];
  const topAngle = angles[0];
  const totalAngleHolds = angles.reduce((s, a) => s + (a.count ?? 0), 0) || 1;
  const aggressiveShare = angles.length
    ? Math.round(
        (angles.filter((a) => (a.aggression_level ?? 1) >= 4).length /
          angles.length) *
          100
      )
    : 0;

  return (
    <div className="absolute top-6 right-6 w-72 bg-black/80 backdrop-blur-md p-4 rounded-xl border border-gray-700 shadow-2xl">
      <h3 className="text-xs font-bold text-blue-400 uppercase tracking-wider mb-3">
        Operator Profiler
      </h3>
      <div className="space-y-2 text-sm text-gray-300 mb-4">
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Player</span>
          <span className="font-mono">{profile.player_name ?? profile.player_id}</span>
        </div>
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Agent</span>
          <span className="font-mono">{profile.agent ?? "N/A"}</span>
        </div>
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Operator Buy Rate</span>
          <span className="font-mono text-blue-300">{buyPct}%</span>
        </div>
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Rounds (op / played)</span>
          <span className="font-mono">
            {profile.operator_rounds ?? "?"} / {profile.total_rounds}
          </span>
        </div>
        {profile.aggression_avg != null && (
          <div className="flex justify-between border-b border-gray-700 pb-1">
            <span>Avg Aggression</span>
            <span className="font-mono text-amber-300">
              {profile.aggression_avg} / 5
            </span>
          </div>
        )}
      </div>

      <h4 className="text-xs font-bold text-gray-400 uppercase mb-2">
        Preferred Angles
      </h4>
      <div className="space-y-1 mb-3">
        {angles.slice(0, 5).map((angle: any, i: number) => (
          <div key={i} className="flex justify-between text-xs text-gray-300">
            <span>
              Zone {i + 1}
              <span
                className={`ml-1 ${
                  (angle.aggression_level ?? 1) >= 4
                    ? "text-red-400"
                    : (angle.aggression_level ?? 1) <= 2
                      ? "text-blue-400"
                      : "text-gray-500"
                }`}
                title={`Aggression ${angle.aggression_level ?? 1}/5`}
              >
                aggr {angle.aggression_level ?? 1}
              </span>
            </span>
            <span className="font-mono">
              {Math.round(((angle.count ?? 0) / totalAngleHolds) * 100)}% ·{" "}
              {Math.round(angle.count ?? 0)}
            </span>
          </div>
        ))}
        {!angles.length && (
          <div className="text-xs text-gray-500">No Operator holds found.</div>
        )}
      </div>

      {topAngle && (
        <div className="text-[11px] leading-snug text-emerald-300/90 border-t border-gray-700 pt-2">
          <span className="font-semibold">Coach insight:</span>{" "}
          {profile.player_name ?? profile.player_id} holds angle zone 1 in{" "}
          {Math.round((topAngle.count / totalAngleHolds) * 100)}% of their
          Operator rounds
          {aggressiveShare >= 50
            ? " from aggressive forward positions."
            : " from passive back-site positions."}
        </div>
      )}
    </div>
  );
};

export default OperatorPanel;
