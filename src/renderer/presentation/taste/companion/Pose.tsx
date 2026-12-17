import React, { useEffect, useRef } from 'react';
import cheekArt from './poses/tomato-cheek.png';
import cheekRig from './poses/tomato-cheek.json';
import './Companion.css';

/** One-off poses of the companion, each its own looping Lottie. */
const POSES = {
  /** Tomato hood, hands on her cheeks, blinking: the caught-up card. */
  'tomato-cheek': { rig: cheekRig, art: cheekArt },
} as const;

export type PoseId = keyof typeof POSES;

type Player = { destroy(): void; goToAndStop(frame: number): void };

/**
 * A posed companion that loops on its own (blinks, breathing). Drawn by
 * lottie-web's expression-free SVG player, like the companion herself.
 */
export function Pose({
  pose,
  className,
  label,
}: {
  pose: PoseId;
  className?: string;
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = box.current;
    if (!container) return;

    let cancelled = false;
    let player: Player | null = null;
    const { rig, art } = POSES[pose];
    // Point the rig's image at the bundled art.
    const animationData = JSON.parse(JSON.stringify(rig)) as {
      assets: { p: string; u: string }[];
    };
    animationData.assets[0].u = '';
    animationData.assets[0].p = art;

    const reduceMotion =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    void import('lottie-web/build/player/lottie_light')
      .then(({ default: lottie }) => {
        if (cancelled) return;
        player = lottie.loadAnimation({
          container,
          renderer: 'svg',
          loop: true,
          autoplay: !reduceMotion,
          animationData,
          rendererSettings: { preserveAspectRatio: 'xMidYMax meet' },
        }) as unknown as Player;
        if (reduceMotion) player.goToAndStop(0);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      player?.destroy();
    };
  }, [pose]);

  return (
    <div
      ref={box}
      className={`taste-companion taste-pose${className ? ` ${className}` : ''}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-pose={pose}
    />
  );
}
