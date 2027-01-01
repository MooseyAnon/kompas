import React, { useEffect, useRef } from 'react';
import { JellyButton } from '../../../JellyButton';
import { Actions, Heading, SetupKopi } from '../pieces';

/**
 * Their name, written by hand on a little ID card as they type. When the
 * CV has been read and they haven't typed, it starts with the CV's name.
 */
export function NameStep({
  value,
  fromCv,
  onChange,
  onNext,
}: {
  value: string;
  fromCv: string | null;
  onChange: (value: string) => void;
  onNext: () => void;
}) {
  const typed = useRef(false);

  useEffect(() => {
    if (fromCv && !typed.current && !value.trim()) onChange(fromCv);
  }, [fromCv, value, onChange]);

  const filledFromCv = Boolean(fromCv) && value === fromCv;

  return (
    <div className="taste-ob-step taste-ob-name">
      <Heading title="What should we call *you*?" tone="pink" />
      <form
        className="taste-ob-id"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) onNext();
        }}
      >
        <span className="taste-ob-id-slot" aria-hidden="true" />
        <div className="taste-ob-id-face">
          <label>
            <span>NAME</span>
            <input
              value={value}
              maxLength={60}
              autoFocus
              placeholder="Your name"
              onChange={(event) => {
                typed.current = true;
                onChange(event.target.value);
              }}
            />
          </label>
        </div>
      </form>
      <p className="taste-ob-hint taste-ob-name-note">
        {filledFromCv
          ? 'From your CV ✨ Change it if you go by something else'
          : 'Pst… we won’t use this on your CV. It’s just so we know what to ' +
            'call you 😗'}
      </p>
      <Actions
        primary={
          value.trim() && (
            <JellyButton size="lg" onClick={onNext}>
              That’s me
            </JellyButton>
          )
        }
      />
      <SetupKopi
        line={
          value.trim()
            ? `Nice to meet you, ${value.trim()}! 🫶`
            : 'I’m Kompas, btw 👋'
        }
        cheer={value.trim() ? 'named' : ''}
      />
    </div>
  );
}
