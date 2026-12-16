import React from 'react';

/**
 * A floating 3D object placed in design coordinates (its exported image
 * is already drawn at the design's angle). It bobs gently on its own
 * rhythm.
 */
export function Float({
  src,
  left,
  top,
  width,
  height,
  duration = 7,
  delay = 0,
}: {
  src: string;
  left: number;
  top: number;
  width: number;
  height: number;
  duration?: number;
  delay?: number;
}) {
  const style = {
    left,
    top,
    width,
    height,
    '--taste-bob-duration': `${duration}s`,
    '--taste-bob-delay': `${delay}s`,
  } as React.CSSProperties;

  return (
    <div className="taste-float" style={style} aria-hidden="true">
      <img src={src} alt="" />
    </div>
  );
}
