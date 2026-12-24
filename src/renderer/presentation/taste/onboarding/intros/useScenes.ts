import { useEffect, useRef, useState } from 'react';

/** One beat of an intro: its name and when it starts, in ms. */
export type Scene<Name extends string> = { name: Name; at: number };

function prefersReducedMotion(): boolean {
  return (
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  );
}

function windowIsActive(): boolean {
  return document.visibilityState !== 'hidden' && document.hasFocus();
}

/**
 * Whether the window is in front and focused. An intro only plays then,
 * so it isn't half over by the time someone comes back to the window.
 */
function useWindowActive(): boolean {
  const [active, setActive] = useState(windowIsActive);

  useEffect(() => {
    const update = () => setActive(windowIsActive());
    const blur = () => setActive(false);

    window.addEventListener('focus', update);
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  return active;
}

/**
 * Steps an intro through its scenes on a clock. The class names it gives
 * back keep every scene reached so far (`at-jump at-scatter …`), so the
 * CSS for a later scene overrides an earlier one and elements transition
 * between them. Skipping (or reduced motion) goes straight to the last,
 * and `startAtEnd` starts there. `scenes` must keep its identity between
 * renders (a module constant), or the clock restarts.
 *
 * The clock stops while the window is in the background, and the class
 * names then include `is-paused`, which pauses the CSS animations too.
 */
export function useScenes<Name extends string>(
  scenes: readonly Scene<Name>[],
  startAtEnd = false,
): { scene: Name; className: string; skip: () => void } {
  const last = scenes.length - 1;
  const [index, setIndex] = useState(() =>
    startAtEnd || prefersReducedMotion() ? last : 0,
  );
  const active = useWindowActive();
  const played = useRef(0);

  // Every scene is timed from the start, less what has already played,
  // so pausing and resuming doesn't drift.
  useEffect(() => {
    if (!active) return;

    const resumedAt = Date.now();
    const timers = scenes.map((scene, next) =>
      setTimeout(
        () => setIndex((current) => Math.max(current, next)),
        Math.max(0, scene.at - played.current),
      ),
    );

    return () => {
      played.current += Date.now() - resumedAt;
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [scenes, active]);

  const reached = scenes
    .slice(0, index + 1)
    .map((scene) => `at-${scene.name}`)
    .join(' ');
  const className = active ? reached : `${reached} is-paused`;

  return { scene: scenes[index].name, className, skip: () => setIndex(last) };
}
