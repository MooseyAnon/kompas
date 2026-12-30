import React from 'react';
import type { CvContent, CvEntry } from '../../../shared/contracts/cv';
import { Button } from '../../presentation/components/Button';

export const CV_ENTRY_SECTIONS = [
  ['experience', 'Work experience', 'Role'],
  ['education', 'Education', 'Qualification'],
  ['projects', 'Projects', 'Project'],
] as const;

export const CV_PERSONAL_FIELDS = [
  ['name', 'Name'],
  ['location', 'Location'],
  ['email', 'Email'],
  ['phone', 'Phone'],
  ['website', 'Website'],
] as const;

export function CvText({
  label,
  value,
  onChange,
  multiline,
  placeholder,
}: {
  label: string;
  value?: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  placeholder?: string;
}): React.JSX.Element {
  const handleChange = (
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ): void => {
    onChange(event.target.value);
  };

  return (
    <label>
      {label}
      {multiline ? (
        <textarea rows={3} value={value ?? ''} onChange={handleChange} />
      ) : (
        <input
          value={value ?? ''}
          onChange={handleChange}
          placeholder={placeholder}
        />
      )}
    </label>
  );
}

function replaceAt<T>(items: T[], index: number, value: T): T[] {
  return items.map((item, position): T => (position === index ? value : item));
}

function ListActions<T>({
  items,
  index,
  label,
  onChange,
}: {
  items: T[];
  index: number;
  label: string;
  onChange: (items: T[]) => void;
}): React.JSX.Element {
  function move(offset: number): void {
    const next = [...items];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    onChange(next);
  }

  return (
    <div className="profile-actions">
      <Button
        variant="secondary"
        aria-label={`Move ${label} up`}
        disabled={index === 0}
        onClick={(): void => move(-1)}
      >
        Up
      </Button>
      <Button
        variant="secondary"
        aria-label={`Move ${label} down`}
        disabled={index === items.length - 1}
        onClick={(): void => move(1)}
      >
        Down
      </Button>
      <Button
        variant="ghost"
        aria-label={`Remove ${label}`}
        onClick={(): void =>
          onChange(items.filter((_, position): boolean => position !== index))
        }
      >
        Remove
      </Button>
    </div>
  );
}

export function CvTextList({
  items,
  label,
  onChange,
}: {
  items: string[];
  label: 'Skill' | 'Bullet';
  onChange: (items: string[]) => void;
}): React.JSX.Element {
  return (
    <>
      <ol className="cv-fields-list">
        {items.map((item, index): React.JSX.Element => {
          const itemLabel = `${label} ${index + 1}`;
          return (
            <li key={index}>
              <CvText
                label={itemLabel}
                value={item}
                multiline={label === 'Bullet'}
                onChange={(value): void =>
                  onChange(replaceAt(items, index, value))
                }
              />
              <ListActions
                items={items}
                index={index}
                label={itemLabel.toLowerCase()}
                onChange={onChange}
              />
            </li>
          );
        })}
      </ol>
      <Button
        variant="secondary"
        onClick={(): void => onChange([...items, ''])}
      >
        Add {label.toLowerCase()}
      </Button>
    </>
  );
}

const entryFields = [
  ['title', 'Title (required)'],
  ['organisation', 'Organisation'],
  ['startDate', 'Start date'],
  ['endDate', 'End date'],
] as const;

export function CvEntries({
  items,
  section,
  onChange,
}: {
  items: CvEntry[];
  section: (typeof CV_ENTRY_SECTIONS)[number];
  onChange: (items: CvEntry[]) => void;
}): React.JSX.Element {
  const [, heading, label] = section;

  return (
    <section>
      <h3>{heading}</h3>
      <ol className="cv-fields-list">
        {items.map((entry, index): React.JSX.Element => {
          const itemLabel = `${label} ${index + 1}`;
          function update(patch: Partial<CvEntry>): void {
            onChange(replaceAt(items, index, { ...entry, ...patch }));
          }

          return (
            <li key={entry.id}>
              <fieldset className="cv-entry-fields">
                <legend>{itemLabel}</legend>
                {entryFields.map(
                  ([key, title]): React.JSX.Element => (
                    <CvText
                      key={key}
                      label={title}
                      value={entry[key]}
                      placeholder={
                        key.endsWith('Date')
                          ? 'YYYY, YYYY-MM or YYYY-MM-DD'
                          : undefined
                      }
                      onChange={(value): void => update({ [key]: value })}
                    />
                  ),
                )}
                <CvTextList
                  items={entry.bullets ?? []}
                  label="Bullet"
                  onChange={(bullets): void => update({ bullets })}
                />
                <ListActions
                  items={items}
                  index={index}
                  label={itemLabel.toLowerCase()}
                  onChange={onChange}
                />
              </fieldset>
            </li>
          );
        })}
      </ol>
      <Button
        variant="secondary"
        onClick={(): void =>
          onChange([...items, { id: crypto.randomUUID(), title: '' }])
        }
      >
        Add {label.toLowerCase()}
      </Button>
    </section>
  );
}

export function CvContact({
  personal,
  onChange,
}: {
  personal?: CvContent['personal'];
  onChange: (personal: NonNullable<CvContent['personal']>) => void;
}): React.JSX.Element {
  return (
    <section>
      <h3>Name and contact</h3>
      {CV_PERSONAL_FIELDS.map(
        ([key, label]): React.JSX.Element => (
          <CvText
            key={key}
            label={label}
            value={personal?.[key]}
            onChange={(value): void => onChange({ ...personal, [key]: value })}
          />
        ),
      )}
    </section>
  );
}
