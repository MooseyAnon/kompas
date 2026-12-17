import React, { useEffect, useRef } from 'react';
import type { HoodId } from './hoods';
import { companionAnimation, SEGMENTS, type Segment } from './rig';
import './Companion.css';

type Player = {
  playSegments(segment: readonly [number, number], now: boolean): void;
  goToAndStop(frame: number, isFrame: boolean): void;
  addEventListener(name: string, callback: () => void): void;
  destroy(): void;
};

/**
 * Head and headpiece only, cut just under the chin: the union of every
 * hood's outline (the octopus is widest, the squid tallest) plus the neck.
 */
const HEAD_VIEW_BOX = '20 20 980 1050';

/** How often (in idle loops) she does a little fidget instead. */
const FIDGET_EVERY = 4;

/**
 * The Taste companion: a pixel-art girl in the chosen headpiece, blinking
 * and glancing about (idle), walking, or held still. Drawn by lottie-web
 * as SVG, in its expression-free build (the app's CSP has no eval).
 */
export function Companion({
  hood,
  segment = 'idle',
  still = false,
  framing = 'full',
  className,
  label,
}: {
  hood: HoodId;
  segment?: Segment;
  still?: boolean;
  /** The whole figure, or a portrait of her head and headpiece. */
  framing?: 'full' | 'head';
  className?: string;
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const motion = useRef({ segment, still });
  motion.current = { segment, still };

  // Start (or hold) the current segment; idle sometimes fidgets.
  const play = useRef(() => {
    const current = player.current;
    if (!current) return;

    const reduceMotion =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const { segment: now, still: hold } = motion.current;
    if (hold || reduceMotion) current.goToAndStop(SEGMENTS[now][0], true);
    else current.playSegments(SEGMENTS[now], true);
  });

  // One player per hood; switching hoods is the only thing that rebuilds.
  useEffect(() => {
    const container = box.current;
    if (!container) return;

    let cancelled = false;
    let loops = 0;

    void import('lottie-web/build/player/lottie_light')
      .then(({ default: lottie }) => {
        if (cancelled) return;
        const created = lottie.loadAnimation({
          container,
          renderer: 'svg',
          loop: false,
          autoplay: false,
          animationData: companionAnimation(hood),
          rendererSettings:
            framing === 'head'
              ? {
                  preserveAspectRatio: 'xMidYMid meet',
                  viewBoxSize: HEAD_VIEW_BOX,
                }
              : { preserveAspectRatio: 'xMidYMax meet' },
        }) as unknown as Player;
        player.current = created;

        created.addEventListener('complete', () => {
          const { segment: now, still: hold } = motion.current;
          if (hold) return;
          loops += 1;
          created.playSegments(
            now === 'idle' && loops % FIDGET_EVERY === 0
              ? SEGMENTS.fidget
              : SEGMENTS[now],
            true,
          );
        });
        play.current();
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      player.current?.destroy();
      player.current = null;
    };
  }, [hood, framing]);

  // Moving or holding still doesn't rebuild the drawing.
  useEffect(() => play.current(), [segment, still]);

  return (
    <div
      ref={box}
      className={`taste-companion${className ? ` ${className}` : ''}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-hood={hood}
      data-framing={framing}
    />
  );
}
