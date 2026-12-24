import { MousePointer2 } from 'lucide-react';
import { useCompanyBrief } from './useCompanyBrief';
import React from 'react';
import starCharm from '../assets/star-charm.png';
import starCircle from '../assets/star-circle.svg';
import starSquare from '../assets/star-square.svg';
import { companyName } from './roleCard';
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

/** Below this a role is a stretch: the match badge turns orange. */
const LOW_MATCH = 50;

/**
 * Sticker shapes cycle so neighbours never match: a starburst, a pill
 * with a cursor, a tag with a dot and a cloud, each at its own angle.
 */
const STICKERS = ['burst', 'pink', 'blue', 'cloud'] as const;
/** Longer than this, a starburst's points would clip the words. */
const BURST_MAX_CHARS = 22;

function stickerShape(skill: string, index: number) {
  const shape = STICKERS[index % STICKERS.length];
  return shape === 'burst' && skill.length > BURST_MAX_CHARS ? 'blue' : shape;
}

/** The big frosted-glass card for the role being shown. */
export function RoleCardView({ card }: { card: RoleCard }) {
  const companyBrief = useCompanyBrief(companyName(card.company));

  return (
    <article className="taste-role-card" aria-label={`${card.title} details`}>
      <div className="taste-role-glass" aria-hidden="true" />

      {card.matchPercent !== null && (
        <p
          className="taste-match"
          data-low={card.matchPercent < LOW_MATCH ? 'true' : undefined}
        >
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
          {companyBrief && (
            <p className="taste-role-company">
              <strong>Who’s {companyName(card.company)}? 🏢</strong>{' '}
              {companyBrief}
            </p>
          )}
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
              heading="What you’ll get"
              className="taste-role-learning"
              lines={card.learning}
              icon={starSquare}
              empty="The listing doesn’t mention perks or growth."
            />

            <section className="taste-role-section taste-role-looking">
              <h3>What they’re looking for</h3>
              {card.lookingFor.length ? (
                <ul className="taste-stickers">
                  {card.lookingFor.map((skill, index) => {
                    const shape = stickerShape(skill, index);
                    return (
                      <li
                        key={skill}
                        style={{ zIndex: card.lookingFor.length - index }}
                        className={`taste-sticker taste-sticker-${shape}`}
                      >
                        {shape === 'pink' && (
                          <MousePointer2
                            className="taste-sticker-icon"
                            aria-hidden="true"
                          />
                        )}
                        {shape === 'blue' && (
                          <span
                            className="taste-sticker-dot"
                            aria-hidden="true"
                          />
                        )}
                        <span>{skill}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="taste-role-empty">
                  No specific requirements listed.
                </p>
              )}
            </section>
          </div>
        </div>
      </div>
    </article>
  );
}
