import React from "react";

interface OperatorPanelProps {
  profile: any;
}

const OperatorPanel: React.FC<OperatorPanelProps> = ({ profile }) => {
  if (!profile) return null;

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
          <span className="font-mono text-blue-300">
            {(profile.operator_buy_rate * 100).toFixed(1)}%
          </span>
        </div>
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Total Rounds</span>
          <span className="font-mono">{profile.total_rounds}</span>
        </div>
      </div>

      <h4 className="text-xs font-bold text-gray-400 uppercase mb-2">Preferred Angles</h4>
      <div className="space-y-1">
        {(profile.preferred_angles ?? []).slice(0, 5).map((angle: any, i: number) => (
          <div key={i} className="flex justify-between text-xs text-gray-300">
            <span>Zone {i + 1}</span>
            <span className="font-mono">{Math.round(angle.count ?? 0)} rounds</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default OperatorPanel;