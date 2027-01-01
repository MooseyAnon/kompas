import { Minus, Square, SquareCheck, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { matchPlaces } from '../pages/onboarding/steps/places';
import {
  LEVELS,
  readSearchSpec,
  saveSearchSpec,
  WORK_SETUPS,
  type SearchSpec,
  type WorkSetup,
} from './searchSetup';
import { JellyButton } from '../JellyButton';
import { Companion } from '../companion/Companion';
import { readHood } from '../companion/hoods';
import magnifier from '../assets/magnifier.png';
import './SearchWindow.css';
import { StageOverlay } from '../Stage';

const MAX_ROLES = 5;

/** A list of typed-in values shown as removable chips. */
function ChipField({
  label,
  hideLabel = false,
  values,
  onChange,
  placeholder,
  suggest,
  max,
}: {
  label: string;
  hideLabel?: boolean;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  suggest?: (query: string) => string[];
  max?: number;
}) {
  const [draft, setDraft] = useState('');
  const full = max !== undefined && values.length >= max;
  const ideas = suggest && draft.trim() ? suggest(draft) : [];

  const add = (value: string) => {
    const text = value.trim();
    setDraft('');
    if (!text || full) return;
    if (values.some((item) => item.toLowerCase() === text.toLowerCase()))
      return;
    onChange([...values, text]);
  };

  return (
    <fieldset className="taste-find-field">
      <legend className={hideLabel ? 'taste-find-quiet' : undefined}>
        {label}
      </legend>
      <div className="taste-find-chips">
        {values.map((value) => (
          <span key={value} className="taste-find-chip">
            {value}
            <button
              type="button"
              aria-label={`Remove ${value}`}
              onClick={() => onChange(values.filter((item) => item !== value))}
            >
              <X aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          aria-label={label}
          value={draft}
          placeholder={full ? 'That’s the max ✋' : placeholder}
          disabled={full}
          maxLength={120}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add(draft);
            }
            if (event.key === 'Backspace' && !draft && values.length)
              onChange(values.slice(0, -1));
          }}
        />
      </div>
      {ideas.length > 0 && (
        <ul className="taste-find-ideas" role="listbox" aria-label={label}>
          {ideas.map((idea) => (
            <li key={idea}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => add(idea)}
              >
                {idea}
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

/** Toggle buttons for a few fixed choices. */
function Toggles<T extends string>({
  label,
  hideLabel = false,
  options,
  values,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  options: readonly T[];
  values: T[];
  onChange: (values: T[]) => void;
}) {
  return (
    <fieldset className="taste-find-field">
      <legend className={hideLabel ? 'taste-find-quiet' : undefined}>
        {label}
      </legend>
      <div className="taste-find-toggles">
        {options.map((option) => {
          const on = values.includes(option);
          return (
            <button
              key={option}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange(
                  on
                    ? values.filter((value) => value !== option)
                    : [...values, option],
                )
              }
            >
              {on ? (
                <SquareCheck aria-hidden="true" />
              ) : (
                <Square aria-hidden="true" />
              )}
              {option}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Where the companion floats, in design pixels; she can be dragged. */
const COMPANION_START = { x: 1330, y: 560 };

/** The companion beside the window, with a word of encouragement. */
function FloatingCompanion() {
  const [at, setAt] = useState(COMPANION_START);
  const [held, setHeld] = useState(false);
  const grab = useRef<{ x: number; y: number; scale: number } | null>(null);

  return (
    <div
      className="taste-find-buddy"
      data-held={held || undefined}
      style={{ left: at.x, top: at.y }}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const scale = box.width / event.currentTarget.offsetWidth || 1;
        grab.current = {
          x: event.clientX / scale - at.x,
          y: event.clientY / scale - at.y,
          scale,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        setHeld(true);
      }}
      onPointerMove={(event) => {
        const from = grab.current;
        if (!from) return;
        setAt({
          x: event.clientX / from.scale - from.x,
          y: event.clientY / from.scale - from.y,
        });
      }}
      onPointerUp={() => {
        grab.current = null;
        setHeld(false);
      }}
      title="Drag me around"
    >
      <p className="taste-find-bubble">
        {held ? 'Wheee! 🎈' : 'Make it work for you.'}
      </p>
      <Companion hood={readHood()} segment={held ? 'walk' : 'idle'} />
    </div>
  );
}

/**
 * "Find your next thing": a frosted window over the deck for changing
 * what the search looks for (roles, places, ways of working, levels) and
 * starting a fresh search, with the companion floating alongside.
 */
export function SearchWindow({
  onClose,
  onSearched,
}: {
  onClose: () => void;
  /** The search was saved: time to run it. */
  onSearched: () => void;
}) {
  const [spec, setSpec] = useState<SearchSpec | null>(null);
  const [saved, setSaved] = useState<SearchSpec | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    const empty = { roles: [], levels: [], locations: [], setups: [] };
    readSearchSpec().then(
      (loaded) => {
        if (!current) return;
        setSpec(loaded);
        setSaved(loaded);
      },
      () => current && setSpec(empty),
    );
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const change = (part: Partial<SearchSpec>) =>
    setSpec((known) => (known ? { ...known, ...part } : known));

  const search = async () => {
    if (!spec || saving) return;
    if (!spec.roles.length) {
      setStatus('Add at least one role to look for 👀');
      return;
    }

    setSaving(true);
    setStatus(null);
    try {
      await saveSearchSpec(spec);
      onSearched();
    } catch {
      setStatus('That search couldn’t be saved. Try again?');
    } finally {
      setSaving(false);
    }
  };

  return (
    <StageOverlay>
      <div className="taste-find-backdrop" onClick={onClose}>
        <section
          className="taste-find"
          role="dialog"
          aria-modal="true"
          aria-label="Find roles"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <header className="taste-find-title">
            <h2>FIND / YOUR NEXT ROLE</h2>
            <div className="taste-find-window-buttons">
              <button type="button" aria-label="Minimise" onClick={onClose}>
                <Minus aria-hidden="true" />
              </button>
              <button type="button" aria-label="Close" onClick={onClose}>
                <X aria-hidden="true" />
              </button>
            </div>
          </header>

          {spec ? (
            <form
              className="taste-find-form"
              onSubmit={(event) => {
                event.preventDefault();
                void search();
              }}
            >
              <div className="taste-find-search">
                <h3>What are you looking for?</h3>
                <div className="taste-find-searchbox">
                  <img src={magnifier} alt="" aria-hidden="true" />
                  <ChipField
                    label="Roles"
                    placeholder="A creative role… then Enter"
                    values={spec.roles}
                    max={MAX_ROLES}
                    onChange={(roles) => change({ roles })}
                  />
                </div>
              </div>

              <p className="taste-find-section">YOUR PREFERENCES</p>

              <div className="taste-find-columns">
                <div>
                  <Toggles
                    label="Experience level"
                    options={LEVELS}
                    values={spec.levels}
                    onChange={(levels) => change({ levels })}
                  />
                </div>
                <div>
                  <Toggles<WorkSetup>
                    label="How you work"
                    hideLabel
                    options={WORK_SETUPS}
                    values={spec.setups}
                    onChange={(setups) => change({ setups })}
                  />
                  <ChipField
                    label="Location"
                    hideLabel
                    placeholder="Where? City, country…"
                    values={spec.locations}
                    suggest={(query) =>
                      matchPlaces(query).map((place) => place.name)
                    }
                    onChange={(locations) => change({ locations })}
                  />
                </div>
              </div>

              <footer className="taste-find-footer">
                <div>
                  {status && (
                    <p role="alert" className="taste-find-status">
                      {status}
                    </p>
                  )}
                  <button
                    type="button"
                    className="taste-find-reset"
                    disabled={!saved}
                    onClick={() => saved && setSpec(saved)}
                  >
                    Reset
                  </button>
                </div>
                <JellyButton size="lg" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Find my next role'}
                </JellyButton>
              </footer>
            </form>
          ) : (
            <p className="taste-find-loading" role="status">
              Loading your search…
            </p>
          )}
        </section>
        <FloatingCompanion />
      </div>
    </StageOverlay>
  );
}

/** The magnifying glass that sits above the CV folder. */
export function SearchLauncher({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      className="taste-find-launch"
      onClick={onOpen}
      aria-label="Find roles"
      title="Find roles"
    >
      <img src={magnifier} alt="" aria-hidden="true" />
      <span>Search</span>
    </button>
  );
}
