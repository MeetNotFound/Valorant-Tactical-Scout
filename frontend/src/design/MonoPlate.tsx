import React from "react";

interface Props {
  /** monogram shown when there is no local image (or it fails to load) */
  letters: string;
  /** local /img path from lib/images, or null */
  src?: string | null;
  /** cover for photos, contain for logos and map icons */
  fit?: "cover" | "contain";
  className?: string;
}

/**
 * Monogram plate that swaps in a downloaded image when one exists. The image
 * sits on top of the initials, so a missing/broken file degrades to exactly
 * the old behaviour (no layout shift, no broken-image icon).
 */
const MonoPlate: React.FC<Props> = ({ letters, src, fit = "cover", className = "" }) => (
  <span className={className}>
    {letters}
    {src && (
      <img
        src={src}
        alt=""
        loading="lazy"
        style={{ objectFit: fit }}
        onError={(e) => {
          // keep the node (React owns it) but fall back to the initials
          e.currentTarget.style.display = "none";
        }}
      />
    )}
  </span>
);

export default MonoPlate;
