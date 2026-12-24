import React from "react";

interface EvidencePanelProps {
  evidence: any;
}

const EvidencePanel: React.FC<EvidencePanelProps> = ({ evidence }) => {
  return (
    <div className="absolute top-6 left-6 w-64 bg-black/80 backdrop-blur-md p-4 rounded-xl border border-gray-700 shadow-2xl">
      <h3 className="text-xs font-bold text-blue-400 uppercase tracking-wider mb-3">
        Evidence Panel
      </h3>
      <div className="space-y-2 text-sm text-gray-300">
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Matches Analyzed</span>
          <span className="font-mono text-blue-300">{evidence?.total_matches_analyzed ?? 0}</span>
        </div>
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Rounds Analyzed</span>
          <span className="font-mono text-blue-300">{evidence?.total_rounds_analyzed ?? 0}</span>
        </div>
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Agents Covered</span>
          <span className="font-mono text-blue-300">{evidence?.agents_covered ?? 0}</span>
        </div>
        <div className="flex justify-between border-b border-gray-700 pb-1">
          <span>Maps Covered</span>
          <span className="font-mono text-blue-300">{evidence?.maps_covered?.length ?? 0}</span>
        </div>
        <div className="mt-3 text-xs text-gray-500">
          Archive scope: all analysed series
        </div>
      </div>
    </div>
  );
};

export default EvidencePanel;