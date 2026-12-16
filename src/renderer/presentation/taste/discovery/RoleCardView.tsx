import React from 'react';
import starCharm from '../assets/star-charm.png';
import starCircle from '../assets/star-circle.svg';
import starSquare from '../assets/star-square.svg';
import type { RoleCard, RoleLine } from './roleCard';

function Line({ line, icon }: { line: RoleLine; icon: string }) {
  return (
    <li>
      <img src={icon} alt="" aria-hidden="true" />
      <p>
        {line.lead && <strong>{line.lead} - </strong>}
        {line.rest}
      </p>
    </li>
  );
}

function Section({
  heading,
  className,
  lines,
  icon,
  empty,
}: {
  heading: string;
  className: string;
  lines: RoleLine[];
  icon: string;
  empty: string;
}) {
  return (
    <section className={`taste-role-section ${className}`}>
      <h3>{heading}</h3>
      <div className="taste-role-note">
        {lines.length ? (
          <ul>
            {lines.map((line, index) => (
              <Line key={index} line={line} icon={icon} />
            ))}
          </ul>
        ) : (
          <p className="taste-role-empty">{empty}</p>
        )}
      </div>
    </section>
  );
}

/** Sticker styles cycle so neighbouring requirements never match. */
const STICKERS = ['burst', 'pink', 'blue', 'yellow'] as const;

/** The big frosted-glass card for the role being shown. */
export function RoleCardView({
  card,
  onViewFull,
}: {
  card: RoleCard;
  onViewFull: () => void;
}) {
  return (
    <article className="taste-role-card" aria-label={`${card.title} details`}>
      <div className="taste-role-glass" aria-hidden="true" />

      {card.matchPercent !== null && (
        <p className="taste-match">
          <span className="taste-match-value">{card.matchPercent}%</span> match
        </p>
      )}

      <img className="taste-charm" src={starCharm} alt="" aria-hidden="true" />

      <div className="taste-role-body">
        <div className="taste-role-intro">
          {card.tags.length > 0 && (
            <ul className="taste-tags" aria-label="Role facts">
              {card.tags.map((tag) => (
                <li
                  key={tag.kind}
                  className={`taste-tag taste-tag-${tag.kind}`}
                >
                  {tag.text}
                </li>
              ))}
            </ul>
          )}
          {card.summary && <p className="taste-role-summary">{card.summary}</p>}
        </div>

        <div className="taste-role-columns">
          <Section
            heading="What you’ll do"
            className="taste-role-doing"
            lines={card.doing}
            icon={starCircle}
            empty="The listing doesn’t spell out the day-to-day."
          />
          <div className="taste-role-right">
            <Section
              heading="What you’ll learn"
              className="taste-role-learning"
              lines={card.learning}
              icon={starSquare}
              empty="The listing doesn’t mention perks or growth."
            />

            <section className="taste-role-section taste-role-looking">
              <h3>What they’re looking for</h3>
              {card.lookingFor.length ? (
                <ul className="taste-stickers">
                  {card.lookingFor.map((skill, index) => (
                    <li
                      key={skill}
                      className={`taste-sticker taste-sticker-${STICKERS[index % STICKERS.length]}`}
                    >
                      {skill}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="taste-role-empty">
                  No specific requirements listed.
                </p>
              )}
            </section>
          </div>
        </div>

        <button type="button" className="taste-view-full" onClick={onViewFull}>
          View full role
        </button>
      </div>
    </article>
  );
}
