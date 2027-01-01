import React, { useEffect, useRef, useState } from 'react';
import { JellyButton } from '../../../JellyButton';
import { Actions, Heading, SetupKopi } from '../pieces';
import type { Place } from './places';

/**
 * Pick as many as you like: type and press Enter to add your own, or tap
 * the suggestions. With `suggest`, a dropdown offers matches as you type.
 */
export function PickManyStep({
  title,
  placeholder,
  ideas,
  values,
  tone,
  bubble,
  skipLabel,
  suggest,
  ideasNote,
  onChange,
  onNext,
}: {
  title: string;
  placeholder: string;
  ideas: string[];
  values: string[];
  tone: 'coral' | 'green';
  bubble: string;
  skipLabel: string;
  suggest?: (query: string) => Place[];
  /** A line about where the ideas came from (e.g. "From your CV ✨"). */
  ideasNote?: string | null;
  onChange: (values: string[]) => void;
  onNext: (values: string[]) => void;
}) {
  const [text, setText] = useState('');
  const [highlight, setHighlight] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const has = (value: string) =>
    values.some((item) => item.toLowerCase() === value.toLowerCase());
  const add = (value: string) => {
    const clean = value.trim();
    if (!clean) return values;
    const next = has(clean) ? values : [...values, clean];
    onChange(next);
    setText('');
    setHighlight(0);
    return next;
  };
  const toggle = (value: string) =>
    onChange(
      has(value)
        ? values.filter((item) => item.toLowerCase() !== value.toLowerCase())
        : [...values, value],
    );

  const matches = suggest
    ? suggest(text).filter((place) => !has(place.name))
    : [];
  const chips = [
    ...ideas,
    ...values.filter(
      (value) =>
        !ideas.some((idea) => idea.toLowerCase() === value.toLowerCase()),
    ),
  ];

  return (
    <div className="taste-ob-step taste-ob-answer">
      <Heading title={title} tone={tone === 'coral' ? 'pink' : 'blue'} />
      <form
        className="taste-ob-input"
        data-tone={tone}
        onSubmit={(event) => event.preventDefault()}
      >
        <input
          ref={input}
          value={text}
          placeholder={placeholder}
          maxLength={120}
          aria-label={title}
          role={suggest ? 'combobox' : undefined}
          aria-expanded={suggest ? matches.length > 0 : undefined}
          aria-controls={suggest ? 'taste-ob-suggestions' : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setHighlight(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && matches.length) {
              event.preventDefault();
              setHighlight((highlight + 1) % matches.length);
            }
            if (event.key === 'ArrowUp' && matches.length) {
              event.preventDefault();
              setHighlight((highlight - 1 + matches.length) % matches.length);
            }
            // Enter turns what's typed (or the highlighted place) into a
            // selected badge; Continue moves on.
            if (event.key === 'Enter') {
              event.preventDefault();
              add(matches[highlight]?.name ?? text);
            }
          }}
        />
        {matches.length > 0 && (
          <ul
            id="taste-ob-suggestions"
            className="taste-ob-suggestions"
            role="listbox"
          >
            {matches.map((place, index) => (
              <li
                key={place.name}
                role="option"
                aria-selected={index === highlight}
                onMouseDown={(event) => {
                  event.preventDefault();
                  add(place.name);
                }}
                onMouseEnter={() => setHighlight(index)}
              >
                <strong>{place.name}</strong>
                <span>{place.kind}</span>
              </li>
            ))}
          </ul>
        )}
      </form>
      <div className="taste-ob-ideas" data-tone={tone}>
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            aria-pressed={has(chip)}
            onClick={() => toggle(chip)}
          >
            {chip}
          </button>
        ))}
      </div>
      {ideasNote && <p className="taste-ob-ideas-note">{ideasNote}</p>}
      <Actions
        primary={
          (values.length > 0 || text.trim() !== '') && (
            <JellyButton
              size="lg"
              onClick={() => {
                const typed = matches[highlight]?.name ?? text;
                onNext(typed.trim() ? add(typed) : values);
              }}
            >
              Continue
            </JellyButton>
          )
        }
        secondary={
          !values.length &&
          !text.trim() && (
            <button
              type="button"
              className="taste-ob-link"
              onClick={() => onNext(values)}
            >
              {skipLabel}
            </button>
          )
        }
      />
      <SetupKopi line={bubble} cheer={values.length} />
    </div>
  );
}
