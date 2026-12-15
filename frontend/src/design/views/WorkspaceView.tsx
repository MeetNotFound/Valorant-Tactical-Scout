import React from "react";
import Dashboard from "@/pages/Dashboard";

interface Props {
  /** leave the overlay and return to the previous shell view */
  onExit: () => void;
}

/**
 * The 3D workspace: the original full app (map viewer, heatmaps, replay,
 * analytics tabs) mounted as a fixed overlay above the shell. It mounts
 * fresh on every visit so its scene always re-initialises against the
 * current URL state (?map=, ?match=, ?tab=).
 */
const WorkspaceView: React.FC<Props> = ({ onExit }) => {
  return (
    <div
      className="workspace-overlay od-root"
      data-view="workspace"
      aria-label="3D workspace"
    >
      <button
        className="btn btn-ghost workspace-back"
        type="button"
        onClick={onExit}
        title="Back to the dashboard shell"
      >
        <svg
          className="od-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M15 18l-6-6 6-6" />
        </svg>
        <span className="btn-label">Back to shell</span>
      </button>
      <div className="workspace-host">
        <Dashboard />
      </div>
    </div>
  );
};

export default WorkspaceView;
