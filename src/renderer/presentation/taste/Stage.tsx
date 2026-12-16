import React, { useLayoutEffect, useRef, useState } from 'react';

/** The Figma frames are drawn at this size (a 16" MacBook Pro window). */
export const STAGE_WIDTH = 1728;
export const STAGE_HEIGHT = 1117;

/**
 * Lays out its children at the design size and scales them to fit the
 * window, so a screen never scrolls vertically and keeps its composition
 * at every window size the app allows (see the window's minimum size).
 */
export function Stage({
  children,
  label,
  docked,
  corner,
  width = STAGE_WIDTH,
  height = STAGE_HEIGHT,
}: {
  children: React.ReactNode;
  label?: string;
  /** Kept to the bottom of the window (not the stage), at stage scale. */
  docked?: React.ReactNode;
  /** Kept to the window's bottom-left corner, at stage scale. */
  corner?: React.ReactNode;
  /** The frame's design size, when it isn't the 16" MacBook frame. */
  width?: number;
  height?: number;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;

    const measure = () => {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) return;

      setScale(Math.min(box.width / width, box.height / height));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [width, height]);

  return (
    <div
      className="taste-stage-frame"
      ref={frame}
      style={{ '--taste-scale': scale } as React.CSSProperties}
    >
      <div
        className="taste-stage"
        aria-label={label}
        style={{
          width,
          height,
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      >
        {children}
      </div>
      {docked && <div className="taste-docked">{docked}</div>}
      {corner && <div className="taste-corner">{corner}</div>}
    </div>
  );
}
