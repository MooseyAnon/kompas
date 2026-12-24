import type { IntroRole } from './roles';

/**
 * A pocket-sized deck card for the intros: the same frosted glass,
 * company tile, Handjet tags and blue match pill as the real one.
 */
export function MiniRole({ role }: { role: IntroRole }) {
  return (
    <div className="taste-mini-role" data-tone={role.tone}>
      <span className="taste-mini-glass" />
      <span className="taste-mini-match">{role.match}% match</span>
      <span className="taste-mini-company">
        <span className="taste-mini-mark">{role.company[0]}</span>
        {role.company}
      </span>
      <strong>{role.title}</strong>
      <span className="taste-mini-tags">
        <span className="taste-mini-where">{role.where}</span>
        <span className="taste-mini-kind">{role.kind}</span>
      </span>
    </div>
  );
}
