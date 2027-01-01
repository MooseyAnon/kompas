import React from 'react';
import { HoodPicker } from '../../../companion/HoodPicker';
import type { HoodId } from '../../../companion/hoods';
import { JellyButton } from '../../../JellyButton';
import { Actions, Heading } from '../pieces';

/** The last step: pick the character Kopi wears, then setup saves. */
export function LookStep({
  value,
  busy,
  problem,
  onChange,
  onFinish,
}: {
  value: HoodId;
  busy: boolean;
  problem: string | null;
  onChange: (value: HoodId) => void;
  onFinish: () => void;
}) {
  return (
    <div className="taste-ob-step taste-ob-look">
      <Heading title="Pick your *character*." />
      <HoodPicker value={value} onChange={onChange} />
      <Actions
        primary={
          <JellyButton size="lg" disabled={busy} onClick={onFinish}>
            {busy ? 'Setting up…' : 'Select character'}
          </JellyButton>
        }
        secondary={
          problem && (
            <p className="taste-ob-problem" role="alert">
              {problem}
            </p>
          )
        }
      />
    </div>
  );
}
