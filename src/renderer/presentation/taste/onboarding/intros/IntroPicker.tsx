import { INTROS, type IntroId } from './choice';

/**
 * Dev only: switch intros and replay them, to compare the variations.
 * Clicks stay here so they don't skip the intro underneath.
 */
export function IntroPicker({
  value,
  onPick,
}: {
  value: IntroId;
  onPick: (intro: IntroId) => void;
}) {
  return (
    <div
      className="taste-intro-picker"
      role="group"
      aria-label="Intro variation (dev only)"
      onClick={(event) => event.stopPropagation()}
    >
      <span>Intro</span>
      {INTROS.map((intro) => (
        <button
          key={intro.id}
          type="button"
          aria-pressed={intro.id === value}
          onClick={() => onPick(intro.id)}
        >
          {intro.name}
        </button>
      ))}
      <button type="button" onClick={() => onPick(value)}>
        ↻ Replay
      </button>
    </div>
  );
}
