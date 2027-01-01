import { Check } from 'lucide-react';
import React from 'react';
import { JellyButton } from '../../../JellyButton';
import { LEVELS } from '../../../search/searchSetup';
import { Actions, Heading, SetupKopi } from '../pieces';

/** The sticker shapes the level badges take, in turn. */
const LEVEL_SHAPES = ['burst', 'pink', 'blue', 'cloud'] as const;

/** The levels they're aiming for, as stickers to tick; pick several. */
export function LevelStep({
  values,
  onChange,
  onNext,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  onNext: () => void;
}) {
  return (
    <div className="taste-ob-step taste-ob-level">
      <Heading title="What *level* are we aiming for?" />
      <div className="taste-ob-badges" role="group" aria-label="Levels">
        {LEVELS.map((level, index) => (
          <button
            key={level}
            type="button"
            aria-pressed={values.includes(level)}
            className={`taste-ob-badge taste-ob-badge-${LEVEL_SHAPES[index % LEVEL_SHAPES.length]}`}
            onClick={() =>
              onChange(
                values.includes(level)
                  ? values.filter((item) => item !== level)
                  : LEVELS.filter(
                      (item) => item === level || values.includes(item),
                    ),
              )
            }
          >
            <span className="taste-ob-badge-shape">
              {values.includes(level) && <Check aria-hidden="true" />}
              {level}
            </span>
          </button>
        ))}
      </div>
      <Actions
        primary={
          values.length > 0 && (
            <JellyButton size="lg" onClick={onNext}>
              Lock it in
            </JellyButton>
          )
        }
        secondary={
          !values.length && (
            <button type="button" className="taste-ob-link" onClick={onNext}>
              No clue yet 🤷
            </button>
          )
        }
      />
      <SetupKopi
        line="No wrong answers. Well… a few 😅"
        cheer={values.length}
      />
    </div>
  );
}
