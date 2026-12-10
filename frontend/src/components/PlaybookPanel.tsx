import React, { useMemo, useState } from "react";
import {
  PlaybookEntry,
  PlaybookState,
  loadPlaybooks,
  savePlaybooks,
} from "@/lib/api";

interface PlaybookPanelProps {
  open: boolean;
  onClose: () => void;
  /** snapshot of the current dashboard state, captured on Save */
  currentState: PlaybookState;
  /** apply a saved snapshot back onto the dashboard */
  onLoad: (state: PlaybookState) => void;
}

const inputCls =
  "bg-gray-800 text-white text-sm rounded px-2 py-1 border border-gray-600 focus:ring-2 focus:ring-blue-500 w-full";

/**
 * Coach playbook: named snapshots of the current filter setup + free-form
 * notes, kept in localStorage (staff sharing was cut from scope - this is
 * deliberately local-only).
 */
const PlaybookPanel: React.FC<PlaybookPanelProps> = ({
  open,
  onClose,
  currentState,
  onLoad,
}) => {
  const [entries, setEntries] = useState<PlaybookEntry[]>(() => loadPlaybooks());
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);

  const active = useMemo(
    () => entries.find((e) => e.id === activeId) || null,
    [entries, activeId]
  );

  if (!open) return null;

  const persist = (list: PlaybookEntry[]) => {
    setEntries(list);
    savePlaybooks(list);
  };

  const handleSave = () => {
    const label =
      name.trim() ||
      `${currentState.mapId} plan ${new Date().toLocaleDateString()}`;
    const entry: PlaybookEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: label,
      savedAt: Date.now(),
      notes,
      state: currentState,
    };
    persist([entry, ...entries]);
    setName("");
    setActiveId(entry.id);
  };

  const handleLoad = (e: PlaybookEntry) => {
    setActiveId(e.id);
    setNotes(e.notes);
    onLoad(e.state);
  };

  const handleDelete = (id: string) => {
    persist(entries.filter((e) => e.id !== id));
    if (activeId === id) setActiveId(null);
  };

  return (
    <div className="absolute top-24 left-1/2 -translate-x-1/2 w-[420px] z-50 bg-black/90 backdrop-blur-md rounded-xl border border-gray-700 shadow-2xl overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-700">
        <h3 className="text-xs font-bold text-amber-400 uppercase tracking-wider">
          📘 Coach Playbook
        </h3>
        <button
          onClick={onClose}
          className="text-gray-400 hover:text-white text-sm px-1"
          title="Close"
        >
          ✕
        </button>
      </div>

      <div className="p-3 space-y-2">
        <div className="text-[10px] uppercase tracking-wider text-gray-500">
          Save current setup
        </div>
        <div className="flex gap-2">
          <input
            className={inputCls}
            placeholder={`e.g. ${currentState.mapId} anti-op plan`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSave()}
          />
          <button
            onClick={handleSave}
            className="shrink-0 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium"
          >
            Save
          </button>
        </div>
        <textarea
          className={`${inputCls} h-16 resize-none`}
          placeholder="Coach notes: default setups, calls, who plays where..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <div className="text-[10px] uppercase tracking-wider text-gray-500 pt-1">
          Saved playbooks ({entries.length})
        </div>
        <div className="max-h-40 overflow-y-auto space-y-1.5">
          {entries.length === 0 && (
            <div className="text-xs text-gray-500">
              Nothing saved yet. Set up the map, filters and anti-strat team,
              then hit Save.
            </div>
          )}
          {entries.map((e) => (
            <div
              key={e.id}
              className={`rounded border px-2.5 py-2 flex items-center gap-2 ${
                e.id === activeId
                  ? "border-amber-500/60 bg-amber-500/10"
                  : "border-gray-700 bg-black/40"
              }`}
            >
              <div className="flex-1 min-w-0">
                <div className="text-sm text-gray-100 font-medium truncate">
                  {e.name}
                </div>
                <div className="text-[10px] text-gray-500 truncate">
                  {e.state.mapId} · {e.state.side} ·{" "}
                  {new Date(e.savedAt).toLocaleString()}
                  {e.notes ? ` · ${e.notes}` : ""}
                </div>
              </div>
              <button
                onClick={() => handleLoad(e)}
                className="text-xs px-2 py-1 rounded bg-sky-700 hover:bg-sky-600 text-white"
              >
                Load
              </button>
              <button
                onClick={() => handleDelete(e.id)}
                className="text-xs px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-gray-200"
                title="Delete"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        {active && (
          <div className="text-[10px] text-amber-300/80">
            Loaded: {active.name} — the map now reflects this plan.
          </div>
        )}
      </div>
    </div>
  );
};

export default PlaybookPanel;
