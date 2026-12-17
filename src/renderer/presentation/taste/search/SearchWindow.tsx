import { Minus, Search, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { matchPlaces } from '../onboarding/places';
import {
  LEVELS,
  readSearchSpec,
  saveSearchSpec,
  WORK_SETUPS,
  type SearchSpec,
  type WorkSetup,
} from '../searchSetup';
import '../profile/FilesWindow.css';
import './SearchWindow.css';

const MAX_ROLES = 5;

/** A list of typed-in values shown as removable chips. */
function ChipField({
  label,
  values,
  onChange,
  placeholder,
  suggest,
  max,
}: {
  label: string;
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
      <legend>{label}</legend>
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
  options,
  values,
  onChange,
}: {
  label: string;
  options: readonly T[];
  values: T[];
  onChange: (values: T[]) => void;
}) {
  return (
    <fieldset className="taste-find-field">
      <legend>{label}</legend>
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
              {option}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * "Find roles": an old-school search window over the deck, for changing
 * what the search looks for (roles, places, ways of working, levels) and
 * starting a fresh search.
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
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    readSearchSpec().then(
      (loaded) => current && setSpec(loaded),
      () =>
        current &&
        setSpec({ roles: [], levels: [], locations: [], setups: [] }),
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
    <div className="taste-files-backdrop" onClick={onClose}>
      <section
        className="taste-xp taste-find"
        role="dialog"
        aria-modal="true"
        aria-label="Find roles"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <header className="taste-xp-title">
          <span aria-hidden="true">🔎</span>
          <h2>Find roles</h2>
          <div className="taste-xp-window-buttons">
            <button type="button" aria-label="Minimise" onClick={onClose}>
              <Minus aria-hidden="true" />
            </button>
            <button
              type="button"
              className="taste-xp-close"
              aria-label="Close"
              onClick={onClose}
            >
              <X aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="taste-find-body">
          <aside className="taste-find-side" aria-hidden="true">
            <span className="taste-find-dog">🐶</span>
            <p>What are you looking for?</p>
            <small>
              Change anything, then hit Search. New roles land in your deck as
              they’re found.
            </small>
          </aside>

          {spec ? (
            <form
              className="taste-find-form"
              onSubmit={(event) => {
                event.preventDefault();
                void search();
              }}
            >
              <ChipField
                label="Roles"
                placeholder="e.g. Product designer, then Enter"
                values={spec.roles}
                max={MAX_ROLES}
                onChange={(roles) => change({ roles })}
              />
              <ChipField
                label="Where"
                placeholder="City, country or Remote"
                values={spec.locations}
                suggest={(query) =>
                  matchPlaces(query).map((place) => place.name)
                }
                onChange={(locations) => change({ locations })}
              />
              <Toggles<WorkSetup>
                label="Office setup"
                options={WORK_SETUPS}
                values={spec.setups}
                onChange={(setups) => change({ setups })}
              />
              <Toggles
                label="Level"
                options={LEVELS}
                values={spec.levels}
                onChange={(levels) => change({ levels })}
              />
              <div className="taste-find-actions">
                {status && (
                  <p role="alert" className="taste-find-status">
                    {status}
                  </p>
                )}
                <button type="button" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="taste-find-go"
                  disabled={saving}
                >
                  <Search aria-hidden="true" />
                  {saving ? 'Searching…' : 'Search'}
                </button>
              </div>
            </form>
          ) : (
            <p className="taste-xp-empty" role="status">
              Loading your search…
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

/** The little search window icon that sits above the CV folder. */
export function SearchLauncher({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      className="taste-find-launch"
      onClick={onOpen}
      aria-label="Find roles"
      title="Find roles"
    >
      <span className="taste-find-launch-bar" aria-hidden="true" />
      <Search aria-hidden="true" />
      <span className="taste-find-launch-name">Search</span>
    </button>
  );
}
