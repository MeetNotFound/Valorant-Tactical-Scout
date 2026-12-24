import React, { useCallback, useState } from "react";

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
 * Monogram plate that swaps in a downloaded image when one exists. The letters
 * stay visible only while the image is loading or if it fails - as soon as the
 * image paints it takes over completely, so nothing (logo transparency, photo
 * letterboxing) can show the initials through. A missing/broken file degrades
 * to exactly the old behaviour (no layout shift, no broken-image icon).
 */
const MonoPlate: React.FC<Props> = ({ letters, src, fit = "cover", className = "" }) => {
  // null = waiting, true = image ready (hide letters), false = failed (show letters)
  const [ready, setReady] = useState<boolean | null>(null);

  // cached images can be complete before React attaches onLoad
  const ref = useCallback((img: HTMLImageElement | null) => {
    if (!img) return;
    if (img.complete) setReady(img.naturalWidth > 0);
  }, []);

  const showImg = !!src && ready !== false;
  const showLetters = !showImg || ready !== true;

  return (
    <span className={className}>
      {showLetters ? letters : null}
      {showImg && (
        <img
          ref={ref}
          src={src!}
          alt=""
          loading="lazy"
          style={{ objectFit: fit }}
          onLoad={() => setReady(true)}
          onError={() => setReady(false)}
        />
      )}
    </span>
  );
};

export default MonoPlate;
