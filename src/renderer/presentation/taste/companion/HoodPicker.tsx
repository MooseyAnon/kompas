import React, { useRef, useState } from 'react';
import { Companion } from './Companion';
import { HOODS, type HoodId } from './hoods';
import './HoodPicker.css';

/** How far a drag has to travel to count as a swipe. */
const SWIPE_PX = 40;

/**
 * Character select, arcade style: she stands in the middle in a yellow
 * card; slide (arrows, arrow keys or a swipe) to try each headpiece on.
 * Every look is mounted at once and only the one showing moves, so
 * switching never flickers.
 */
export function HoodPicker({
  value,
  onChange,
}: {
  value: HoodId;
  onChange: (hood: HoodId) => void;
}) {
  const index = Math.max(
    0,
    HOODS.findIndex((hood) => hood.id === value),
  );
  const [direction, setDirection] = useState<'left' | 'right'>('right');
  const start = useRef<number | null>(null);
  const at = (offset: number) =>
    HOODS[(index + offset + HOODS.length) % HOODS.length];

  const step = (offset: 1 | -1) => {
    setDirection(offset > 0 ? 'right' : 'left');
    onChange(at(offset).id);
  };

  return (
    <div
      className="taste-hoods"
      role="group"
      aria-roledescription="carousel"
      aria-label="Pick your look"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') step(1);
        if (event.key === 'ArrowLeft') step(-1);
      }}
      onPointerDown={(event) => {
        start.current = event.clientX;
      }}
      onPointerUp={(event) => {
        if (start.current === null) return;
        const moved = event.clientX - start.current;
        start.current = null;
        if (Math.abs(moved) >= SWIPE_PX) step(moved < 0 ? 1 : -1);
      }}
    >
      <div className="taste-hoods-side taste-hoods-prev" aria-hidden="true">
        <Companion hood={at(-1).id} still />
      </div>
      <div className="taste-hoods-side taste-hoods-next" aria-hidden="true">
        <Companion hood={at(1).id} still />
      </div>

      <button
        type="button"
        className="taste-hoods-arrow"
        data-side="left"
        aria-label={`Try the ${at(-1).name.toLowerCase()} hood`}
        onClick={() => step(-1)}
      />
      <div
        className="taste-hoods-card"
        key={value}
        data-direction={direction}
        aria-live="polite"
      >
        <p className="taste-hoods-name">{HOODS[index].name}</p>
        <div className="taste-hoods-stage">
          {HOODS.map((hood) => (
            <Companion
              key={hood.id}
              hood={hood.id}
              still={hood.id !== value}
              className="taste-hoods-look"
              label={
                hood.id === value ? `Her, in the ${hood.name} hood` : undefined
              }
            />
          ))}
        </div>
        <p className="taste-hoods-line">{HOODS[index].line}</p>
      </div>
      <button
        type="button"
        className="taste-hoods-arrow"
        data-side="right"
        aria-label={`Try the ${at(1).name.toLowerCase()} hood`}
        onClick={() => step(1)}
      />

      <ol className="taste-hoods-dots" aria-hidden="true">
        {HOODS.map((hood) => (
          <li key={hood.id} data-on={hood.id === value || undefined} />
        ))}
      </ol>
    </div>
  );
}
