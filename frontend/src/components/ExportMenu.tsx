import React, { useEffect, useRef, useState } from "react";
import { Evidence, HeatmapPoint, Match, MatchDetail } from "@/lib/api";
import { downloadCsv, downloadJson } from "@/lib/export";
import { toast } from "./Toast";

interface ExportMenuProps {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  heatmapPoints: HeatmapPoint[];
  matches: Match[];
  evidence?: Evidence | null;
  focused?: MatchDetail | null;
  mapId: string;
  scopeMatchCount?: number | null;
}

/**
 * Export the current view from the toolbar: heatmap points as CSV, the
 * match browser list as CSV, or a full JSON snapshot (filters + evidence +
 * focused match) for sharing/analysis outside the app.
 */
const ExportMenu: React.FC<ExportMenuProps> = ({
  open,
  onToggle,
  onClose,
  heatmapPoints,
  matches,
  evidence,
  focused,
  mapId,
  scopeMatchCount,
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, onClose]);

  const items: { label: string; hint: string; run: () => void }[] = [
    {
      label: "📊 Heatmap CSV",
      hint: `${heatmapPoints.length} points (x, y, agent, ability, intensity)`,
      run: () => {
        if (!heatmapPoints.length) {
          toast.info("Nothing to export - the heatmap is empty.");
          return;
        }
        downloadCsv(
          `heatmap_${mapId.toLowerCase()}`,
          ["x", "y", "z", "intensity", "agent", "ability", "round_count", "sample_size"],
          heatmapPoints.map((p) => [
            p.x, p.y, p.z, p.intensity, p.agent, p.ability,
            p.round_count, p.sample_size,
          ])
        );
        toast.success(`Exported ${heatmapPoints.length} heatmap points.`);
      },
    },
    {
      label: "🗂️ Match list CSV",
      hint: `${matches.length} rows from the match browser`,
      run: () => {
        if (!matches.length) {
          toast.info("Open the match browser first - the list is empty.");
          return;
        }
        downloadCsv(
          "matches",
          [
            "match_id", "tournament", "stage", "scheduled_start",
            "team1", "team2", "team1_score", "team2_score", "map", "total_rounds",
          ],
          matches.map((m) => [
            m.match_id, m.tournament, m.stage, m.scheduled_start,
            m.team1_name, m.team2_name, m.team1_score, m.team2_score,
            m.map, m.total_rounds,
          ])
        );
        toast.success(`Exported ${matches.length} matches.`);
      },
    },
    {
      label: "💾 Snapshot JSON",
      hint: "filters + evidence + focused match (full view)",
      run: () => {
        downloadJson("valscout_snapshot", {
          exported_at: new Date().toISOString(),
          map: mapId,
          focused_match: focused ?? null,
          scope_match_count: scopeMatchCount ?? null,
          evidence: evidence ?? null,
          heatmap_points: heatmapPoints,
        });
        toast.success("Snapshot exported.");
      },
    },
  ];

  return (
    <div ref={ref} className="relative">
      <button
        onClick={onToggle}
        className="px-3 py-1.5 rounded-lg border text-sm font-medium bg-gray-800 border-gray-600 text-gray-300 hover:border-gray-400"
        title="Export the current view (CSV / JSON)"
      >
        ⬇️ Export
      </button>
      {open && (
        <div className="absolute bottom-full mb-2 left-0 w-64 bg-black/95 border border-gray-700 rounded-xl shadow-2xl overflow-hidden z-50">
          <div className="px-3 py-2 border-b border-gray-800 text-[10px] uppercase tracking-wider text-gray-500 font-bold">
            Export current view
          </div>
          {items.map((it) => (
            <button
              key={it.label}
              onClick={() => {
                it.run();
                onClose();
              }}
              className="block w-full text-left px-3 py-2 hover:bg-gray-800 transition-colors"
            >
              <span className="block text-sm text-gray-200">{it.label}</span>
              <span className="block text-[10px] text-gray-500">{it.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default ExportMenu;
