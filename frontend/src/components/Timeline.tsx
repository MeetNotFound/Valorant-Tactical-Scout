import React, { useCallback } from "react";
import { GameML, MLRibbon } from "@/lib/api";

interface TimelineProps {
  currentRound: number;
  totalRounds: number;
  onRoundChange: (round: number) => void;
  onPlayToggle: () => void;
  isPlaying: boolean;
  /** 0..1 through the current round's replay, when the map has one */
  progress?: number;
  durationS?: number;
  /** true when per-round replay data is available (vs. round snapshots) */
  hasReplay?: boolean;
  /** current playhead inside the round, in seconds (drives the time slider) */
  playheadS?: number;
  /** jump the round's playback to `t` seconds */
  onSeek?: (t: number) => void;
  /** playback rate multiplier: 0.5 = slow-mo, 1 = default, 4 = fast */
  speed?: number;
  onSpeedChange?: (speed: number) => void;
  /** model's baseline P(attacker) for every round of this match */
  modelCurve?: GameML | null;
  /** P(attacker) resampled through the round's events, at the playhead */
  ribbon?: MLRibbon | null;
}

function clock(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const Timeline: React.FC<TimelineProps> = ({
  currentRound,
  totalRounds,
  onRoundChange,
  onPlayToggle,
  isPlaying,
  progress = 0,
  durationS = 0,
  hasReplay = false,
  playheadS = 0,
  onSeek,
  speed = 1,
  onSpeedChange,
  modelCurve,
  ribbon,
}) => {
  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onRoundChange(parseInt(e.target.value, 10));
    },
    [onRoundChange]
  );

  // Model P(attacker) at the playhead: last sample at or before the cursor,
  // so the number moves as the round plays out (first blood, plant, ...).
  const liveP: number | null = (() => {
    const pts = ribbon?.points;
    if (!pts || pts.length === 0) return null;
    let p = pts[0].p;
    for (const pt of pts) {
      if (pt.t <= playheadS) p = pt.p;
      else break;
    }
    return p;
  })();

  const curvePts = modelCurve?.points ?? [];
  const curveIndex = curvePts.findIndex((pt) => pt.round === currentRound);

  return (
    <div className="absolute bottom-6 right-6 w-72 bg-black/80 backdrop-blur-md p-4 rounded-xl border border-gray-700 shadow-2xl">
      <div className="flex items-center gap-2 mb-3">
        <button
          onClick={onPlayToggle}
          className="flex items-center justify-center w-8 h-8 border border-gray-600 bg-gray-800 hover:border-gray-400 text-gray-200"
          title={hasReplay ? "Play the round out (agents move, utility lands)" : "Step through rounds"}
          aria-label={isPlaying ? "Pause" : "Play"}
        >
          {isPlaying ? (
            <svg className="od-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="7" y="5" width="3.5" height="14" />
              <rect x="13.5" y="5" width="3.5" height="14" />
            </svg>
          ) : (
            <svg className="od-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5v13l11-6.5z" />
            </svg>
          )}
        </button>
        <span className="text-xs text-gray-300 font-mono">
          Round {currentRound} / {totalRounds}
        </span>
        {hasReplay && (
          <span className="ml-auto text-[10px] font-mono text-gray-400">
            {clock(progress * durationS)} / {clock(durationS)}
          </span>
        )}
      </div>
      {hasReplay && (
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-mono text-gray-400 w-9">
            {clock(playheadS)}
          </span>
          <input
            type="range"
            min="0"
            max={Math.max(1, durationS)}
            step="0.5"
            value={Math.min(playheadS, durationS)}
            onChange={(e) => onSeek?.(parseFloat(e.target.value))}
            className="flex-1 accent-blue-500"
            aria-label="Scrub within the round"
            title="Drag to jump anywhere in the round, then press play"
          />
          <span className="text-[10px] font-mono text-gray-400 w-9 text-right">
            {clock(durationS)}
          </span>
        </div>
      )}
      {hasReplay && onSpeedChange && (
        <div className="flex items-center gap-1 mb-2">
          <span className="text-[10px] text-gray-400 mr-1">Speed</span>
          {[0.5, 1, 2, 4].map((s) => (
            <button
              key={s}
              onClick={() => onSpeedChange(s)}
              className={`px-2 py-0.5 text-[10px] font-mono rounded border transition-colors ${
                speed === s
                  ? "bg-blue-600 border-blue-500 text-black"
                  : "bg-gray-800 border-gray-600 text-gray-300 hover:border-gray-400"
              }`}
              title={
                s < 1
                  ? "Slow motion"
                  : s === 1
                    ? "Normal playback"
                    : `${s}x fast forward`
              }
            >
              {s}×
            </button>
          ))}
        </div>
      )}
      {curvePts.length > 0 && (
        <div className="mb-2" data-test="model-ribbon">
          <div className="flex items-baseline justify-between mb-0.5 text-[9px] font-mono uppercase tracking-wider">
            <span className="text-gray-500">Model · P(attacker)</span>
            <span className="tabular-nums" title="Probability the model gives the attacking side right now">
              {liveP != null ? (
                <>
                  <span className="text-red-500">{(liveP * 100).toFixed(0)}%</span>
                  <span className="text-gray-500"> @ {clock(playheadS)}</span>
                </>
              ) : modelCurve?.auc != null ? (
                <span className="text-gray-500">AUC {modelCurve.auc.toFixed(3)}</span>
              ) : null}
            </span>
          </div>
          <svg
            viewBox={`0 0 ${Math.max(1, curvePts.length - 1)} 40`}
            preserveAspectRatio="none"
            className="w-full h-9 border border-gray-700 bg-black/30"
            role="img"
            aria-label="Model win probability per round across this match"
          >
            {/* even-money line */}
            <line
              x1="0" y1="20" x2={Math.max(1, curvePts.length - 1)} y2="20"
              stroke="#C9C3B3" strokeWidth="1" strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            {/* rounds the model misread */}
            {curvePts.map((pt, i) =>
              pt.attacker_won != null && pt.predicted_attacker !== pt.attacker_won ? (
                <line
                  key={`m${i}`}
                  x1={i} y1="0" x2={i} y2="40"
                  stroke="#111110" strokeWidth="1" opacity="0.45"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null
            )}
            {/* the model's read, round by round */}
            <polyline
              points={curvePts.map((pt, i) => `${i},${(1 - pt.p) * 40}`).join(" ")}
              fill="none"
              stroke="#D8232A"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
            {/* playhead round */}
            {curveIndex >= 0 && (
              <line
                x1={curveIndex} y1="0" x2={curveIndex} y2="40"
                stroke="#111110" strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          <div className="flex justify-between mt-0.5 text-[8px] font-mono text-gray-500">
            <span>R1</span>
            <span title="dark ticks = rounds the model misread">
              {curvePts.filter((pt) => pt.attacker_won != null && pt.predicted_attacker !== pt.attacker_won).length} misreads
            </span>
            <span>R{curvePts[curvePts.length - 1]?.round ?? totalRounds}</span>
          </div>
        </div>
      )}
      <input
        type="range"
        min="1"
        max={totalRounds}
        value={currentRound}
        onChange={handleSliderChange}
        className="w-full accent-blue-500"
      />
    </div>
  );
};

export default Timeline;
