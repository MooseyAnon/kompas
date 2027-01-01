import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Room kept between the anchor and the menu, in stage pixels. */
const GAP = 8;

type Placement = { top: number; right: number };

/**
 * Where to draw the menu inside `within`: under the anchor, right edges
 * lined up; above it when there's no room below; else as low as fits.
 * Rects are measured on screen, so they're divided by the stage's scale
 * to get CSS pixels.
 */
function place(
  anchor: HTMLElement,
  within: HTMLElement,
  menu: HTMLElement,
): Placement {
  const box = within.getBoundingClientRect();
  const spot = anchor.getBoundingClientRect();
  const scale = box.width / within.offsetWidth || 1;

  const right = (box.right - spot.right) / scale;
  const below = (spot.bottom - box.top) / scale + GAP;
  const above = (spot.top - box.top) / scale - GAP - menu.offsetHeight;
  const lowest = within.offsetHeight - menu.offsetHeight - GAP;
  if (below <= lowest) return { top: below, right };
  if (above >= GAP) return { top: above, right };

  // Room neither side: slide up until it fits, over the anchor's row.
  return { top: Math.max(GAP, lowest), right };
}

/**
 * A small menu drawn over a scrolling list without being clipped by it.
 * `within` must be positioned (relative or absolute). Clicking elsewhere
 * or pressing Escape closes it.
 */
export function Popover({
  anchor,
  within,
  label,
  className,
  onClose,
  children,
}: {
  anchor: HTMLElement;
  within: HTMLElement;
  label: string;
  className: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);

  useLayoutEffect(() => {
    if (menu.current) setPlacement(place(anchor, within, menu.current));
  }, [anchor, within]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      const inside = menu.current?.contains(target) || anchor.contains(target);
      if (!inside) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [anchor, onClose]);

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      className={className}
      style={{
        position: 'absolute',
        top: placement?.top ?? 0,
        right: placement?.right ?? 0,
        visibility: placement ? 'visible' : 'hidden',
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
    >
      {children}
    </div>
  );
}
