import React, { useCallback } from "react";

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
}) => {
  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onRoundChange(parseInt(e.target.value, 10));
    },
    [onRoundChange]
  );

  return (
    <div className="absolute bottom-6 right-6 w-80 bg-black/80 backdrop-blur-md p-4 rounded-xl border border-gray-700 shadow-2xl">
      <div className="flex items-center gap-2 mb-3">
        <button
          onClick={onPlayToggle}
          className="flex items-center justify-center w-8 h-8 rounded bg-gray-700 hover:bg-gray-600 text-white"
          title={hasReplay ? "Play the round out (agents move, utility lands)" : "Step through rounds"}
        >
          {isPlaying ? "⏸" : "▶"}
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
                  ? "bg-blue-600 border-blue-500 text-white"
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
