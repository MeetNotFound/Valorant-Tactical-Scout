import React, { useState, useEffect, useCallback } from "react";
import Map3D from "@/components/Map3D";
import FilterBar from "@/components/FilterBar";
import EvidencePanel from "@/components/EvidencePanel";
import OperatorPanel from "@/components/OperatorPanel";
import Timeline from "@/components/Timeline";
import { getHeatmap, getEvidence, getAgents, getOperatorProfile, HeatmapPoint } from "@/lib/api";

const DEFAULT_MAP = "Ascent";

const Dashboard: React.FC = () => {
  const [mapId, setMapId] = useState(DEFAULT_MAP);
  const [selectedAgent, setSelectedAgent] = useState("all");
  const [selectedSide, setSelectedSide] = useState("all");
  const [currentRound, setCurrentRound] = useState(1);
  const [totalRounds, setTotalRounds] = useState(24);
  const [isPlaying, setIsPlaying] = useState(false);
  const [heatmapPoints, setHeatmapPoints] = useState<HeatmapPoint[]>([]);
  const [evidence, setEvidence] = useState<any>(null);
  const [agents, setAgents] = useState<any[]>([]);
  const [operatorProfile, setOperatorProfile] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const fetchHeatmap = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getHeatmap({
        map_id: mapId,
        side: selectedSide === "all" ? undefined : selectedSide,
        agent_id: selectedAgent === "all" ? undefined : selectedAgent,
        round_min: currentRound - 5,
        round_max: currentRound + 5,
      });
      setHeatmapPoints(data.points);
      setTotalRounds(data.total_rounds_analyzed || 24);
    } catch (err) {
      console.error("Failed to fetch heatmap", err);
    } finally {
      setLoading(false);
    }
  }, [mapId, selectedAgent, selectedSide, currentRound]);

  const fetchEvidence = useCallback(async () => {
    try {
      const data = await getEvidence();
      setEvidence(data);
    } catch (err) {
      console.error("Failed to fetch evidence", err);
    }
  }, []);

  const fetchAgents = useCallback(async () => {
    try {
      const data = await getAgents();
      setAgents(data);
    } catch (err) {
      console.error("Failed to fetch agents", err);
    }
  }, []);

  useEffect(() => {
    fetchHeatmap();
    fetchEvidence();
    fetchAgents();
  }, [fetchHeatmap, fetchEvidence, fetchAgents]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (isPlaying) {
      interval = setInterval(() => {
        setCurrentRound((prev) => (prev >= totalRounds ? 1 : prev + 1));
      }, 1500);
    }
    return () => clearInterval(interval);
  }, [isPlaying, totalRounds]);

  // Build agent markers for the Three.js scene - one marker per distinct
  // agent (a heatmap can return thousands of binned points; spawning a model
  // per point would tank the frame rate).
  const sceneAgents = (() => {
    const seen = new Map<string, any>();
    for (const p of heatmapPoints) {
      const id = p.agent;
      if (!id || seen.has(id)) continue;
      seen.set(id, {
        agentId: id,
        position: { x: p.x, y: p.y, z: p.z },
        animation: "idle" as const,
        aimVector: { x: 0, y: 1 },
      });
      if (seen.size >= 10) break;
    }
    return Array.from(seen.values());
  })();

  return (
    <div className="relative w-full h-screen bg-gray-950 text-gray-200 overflow-hidden">
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/90 z-50">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
        </div>
      )}

      <Map3D
        mapId={mapId}
        agents={sceneAgents}
        heatmapPoints={heatmapPoints}
        selectedAgentId={selectedAgent === "all" ? undefined : selectedAgent}
      />

      <FilterBar
        maps={[DEFAULT_MAP, "Haven", "Bind", "Split", "Icebox", "Lotus", "Sunset", "Pearl", "Abyss", "Breeze", "Fracture"]}
        agents={agents.map((a) => ({ id: a.agent_id, name: a.name }))}
        onMapChange={setMapId}
        onAgentChange={setSelectedAgent}
        onSideChange={setSelectedSide}
        selectedMap={mapId}
        selectedAgent={selectedAgent}
        selectedSide={selectedSide}
      />

      <Timeline
        currentRound={currentRound}
        totalRounds={totalRounds}
        onRoundChange={setCurrentRound}
        onPlayToggle={() => setIsPlaying((p) => !p)}
        isPlaying={isPlaying}
      />

      <EvidencePanel evidence={evidence} />

      {operatorProfile && <OperatorPanel profile={operatorProfile} />}
    </div>
  );
};

export default Dashboard;