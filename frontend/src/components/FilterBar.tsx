import React from "react";

interface FilterBarProps {
  maps: string[];
  agents: { id: string; name: string }[];
  onMapChange: (map: string) => void;
  onAgentChange: (agent: string) => void;
  onSideChange: (side: string) => void;
  selectedMap: string;
  selectedAgent: string;
  selectedSide: string;
}

const FilterBar: React.FC<FilterBarProps> = ({
  maps,
  agents,
  onMapChange,
  onAgentChange,
  onSideChange,
  selectedMap,
  selectedAgent,
  selectedSide,
}) => {
  return (
    <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex gap-2 bg-black/80 backdrop-blur-md p-4 rounded-xl border border-gray-700">
      <div className="flex items-center gap-2 text-sm text-gray-300">
        <span className="font-medium">Map:</span>
        <select
          value={selectedMap}
          onChange={(e) => onMapChange(e.target.value)}
          className="bg-gray-800 text-white rounded px-2 py-1 border border-gray-600 focus:ring-2 focus:ring-blue-500"
        >
          {maps.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2 text-sm text-gray-300">
        <span className="font-medium">Agent:</span>
        <select
          value={selectedAgent}
          onChange={(e) => onAgentChange(e.target.value)}
          className="bg-gray-800 text-white rounded px-2 py-1 border border-gray-600 focus:ring-2 focus:ring-blue-500"
        >
          <option value="all">All Agents</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2 text-sm text-gray-300">
        <span className="font-medium">Side:</span>
        <select
          value={selectedSide}
          onChange={(e) => onSideChange(e.target.value)}
          className="bg-gray-800 text-white rounded px-2 py-1 border border-gray-600 focus:ring-2 focus:ring-blue-500"
        >
          <option value="all">All</option>
          <option value="attack">Attack</option>
          <option value="defend">Defend</option>
        </select>
      </div>
    </div>
  );
};

export default FilterBar;