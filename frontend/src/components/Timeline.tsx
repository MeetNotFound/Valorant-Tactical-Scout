import React, { useCallback } from "react";

interface TimelineProps {
  currentRound: number;
  totalRounds: number;
  onRoundChange: (round: number) => void;
  onPlayToggle: () => void;
  isPlaying: boolean;
}

const Timeline: React.FC<TimelineProps> = ({
  currentRound,
  totalRounds,
  onRoundChange,
  onPlayToggle,
  isPlaying,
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
        >
          {isPlaying ? "⏸" : "▶"}
        </button>
        <span className="text-xs text-gray-300 font-mono">
          Round {currentRound} / {totalRounds}
        </span>
      </div>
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