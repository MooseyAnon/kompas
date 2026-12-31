import React from 'react';

/**
 * A floating 3D object placed in design coordinates (its exported image
 * is already drawn at the design's angle). It wanders slowly around its
 * spot in the sky, tilting a little, each on its own rhythm; `drift` is
 * how far it may wander, in design pixels.
 */
export function Float({
  src,
  left,
  top,
  width,
  height,
  duration = 7,
  delay = 0,
  drift = 60,
}: {
  src: string;
  left: number;
  top: number;
  width: number;
  height: number;
  duration?: number;
  delay?: number;
  drift?: number;
}) {
  const style = {
    left,
    top,
    width,
    height,
    '--taste-bob-duration': `${duration}s`,
    '--taste-bob-delay': `${delay}s`,
    '--taste-drift': `${drift}px`,
  } as React.CSSProperties;

  return (
    <div className="taste-float" style={style} aria-hidden="true">
      <img src={src} alt="" />
    </div>
  );
}
