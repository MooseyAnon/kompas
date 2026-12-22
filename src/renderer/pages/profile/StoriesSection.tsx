import React, { useEffect, useState } from 'react';
import {
  hasStoryDetails,
  type Experience,
  type ExperienceStory,
  type StoriesList,
  type StoryExtraction,
  type StoryFields,
} from '../../../shared/contracts';
import {
  confirmStory,
  createStory,
  deleteStory,
  listStories,
  retryStoryExtraction,
  updateStory,
} from '../../api';
import { Button } from '../../presentation/components/Button';
import { Card } from '../../presentation/components/Card';
import { errorText } from './editors';

const starFields = {
  situation: 'Situation',
  task: 'Task',
  action: 'Action',
  result: 'Result',
} as const;
const starKeys = ['situation', 'task', 'action', 'result'] as const;
const statusLabels: Record<StoryExtraction['status'], string> = {
  pending: 'Waiting for the local model',
  extracting: 'Extracting stories…',
  completed: 'Extraction complete',
  interrupted: 'Extraction interrupted',
  model_unavailable:
    'Select an installed model in Local AI settings, then retry',
  failed: 'Story extraction failed',
  stale: 'Experience changed during extraction',
};

function isInProgress(item: StoryExtraction): boolean {
  return item.status === 'pending' || item.status === 'extracting';
}

function experienceLabel(item: Experience): string {
  return item.organisation
    ? `${item.roleTitle} · ${item.organisation}`
    : item.roleTitle;
}

export function StoriesSection({
  experiences,
  source,
  onClearSource,
}: {
  experiences: Experience[];
  source?: { id: string; name: string };
  onClearSource: () => void;
}): React.JSX.Element {
  const [data, setData] = useState<StoriesList>();
  const [revision, setRevision] = useState(0);
  const [readError, setReadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<ExperienceStory | 'new' | null>(null);
  const sourceId = source?.id;

  useEffect((): (() => void) => {
    let active = true;
    let timer: number | undefined;

    async function load(): Promise<void> {
      try {
        const result = await listStories(sourceId);
        if (!active) return;
        setData(result);
        setReadError('');
        if (result.extractions.some(isInProgress)) {
          timer = window.setTimeout((): void => void load(), 800);
        }
      } catch (e) {
        if (active) setReadError(errorText(e));
      }
    }

    void load();
    return (): void => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [sourceId, revision]);

  function refresh(): void {
    setRevision((value): number => value + 1);
  }

  async function mutate(
    operation: () => Promise<void>,
    message: string,
  ): Promise<void> {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await operation();
      setEditor(null);
      setNotice(message);
      refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const items = data?.items ?? [];
  const extractions = data?.extractions ?? [];
  const groups = experiences.filter(
    (item): boolean =>
      items.some((story): boolean => story.experienceId === item.id) ||
      extractions.some((job): boolean => job.experienceId === item.id),
  );
  const canAdd = !source && experiences.length > 0;

  return (
    <Card className="profile-stories">
      <header>
        <h2>STAR stories</h2>
        <p>
          Save examples of your work. Review proposals before confirming them.
        </p>
      </header>
      {source && (
        <div className="profile-actions">
          <span>
            Filtered by CV: <strong>{source.name}</strong>
          </span>
          <Button variant="secondary" onClick={onClearSource}>
            Clear source filter
          </Button>
        </div>
      )}
      {canAdd && (
        <Button
          disabled={busy || editor !== null}
          onClick={(): void => setEditor('new')}
        >
          Add story
        </Button>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {readError && (
        <p role="alert">
          {readError}{' '}
          <Button variant="secondary" onClick={refresh}>
            Reload stories
          </Button>
        </p>
      )}
      {!data && !readError && <p role="status">Loading stories…</p>}
      {data && !items.length && (
        <p>
          {source
            ? 'No stories from this CV yet.'
            : canAdd
              ? 'No stories yet. Add one manually or apply a reviewed CV.'
              : 'Add an experience in Profile before writing a story.'}
        </p>
      )}
      {editor === 'new' && (
        <StoryEditor
          experiences={experiences}
          busy={busy}
          onCancel={(): void => setEditor(null)}
          onSave={(id, fields): void =>
            void mutate(
              (): Promise<void> => createStory(id, fields),
              'Story added.',
            )
          }
        />
      )}
      {groups.map(
        (experience): React.JSX.Element => (
          <section
            className="profile-story-group"
            key={experience.id}
            aria-labelledby={`stories-${experience.id}`}
          >
            <h3 id={`stories-${experience.id}`}>
              {experienceLabel(experience)}
            </h3>
            {extractions
              .filter((entry): boolean => entry.experienceId === experience.id)
              .map(
                (entry): React.JSX.Element => (
                  <div className="profile-actions" key={entry.sourceDocumentId}>
                    <span role="status">
                      {entry.sourceName}:{' '}
                      {entry.status === 'completed' && entry.storyCount === 0
                        ? 'Extraction complete — no stories found'
                        : statusLabels[entry.status]}
                    </span>
                    {!isInProgress(entry) && entry.status !== 'completed' && (
                      <Button
                        variant="secondary"
                        disabled={busy || editor !== null}
                        onClick={(): void => {
                          const { experienceId, sourceDocumentId } = entry;
                          void mutate(
                            (): Promise<void> =>
                              retryStoryExtraction({
                                experienceId,
                                sourceDocumentId,
                              }),
                            'Retry requested.',
                          );
                        }}
                      >
                        Retry extraction
                      </Button>
                    )}
                  </div>
                ),
              )}
            {items
              .filter((story): boolean => story.experienceId === experience.id)
              .map(
                (story): React.JSX.Element => (
                  <details className="profile-story" key={story.id}>
                    <summary>
                      <span>{story.title}</span>{' '}
                      <span className="profile-status">
                        {story.verificationStatus === 'user_confirmed'
                          ? 'Confirmed'
                          : 'Unconfirmed proposal'}
                      </span>
                    </summary>
                    <p>
                      {story.sourceName
                        ? `CV that triggered extraction: ${story.sourceName}`
                        : story.provenance
                          ? 'Source CV removed'
                          : 'Manually added'}
                    </p>
                    {editor !== 'new' && editor?.id === story.id ? (
                      <StoryEditor
                        story={story}
                        experiences={experiences}
                        busy={busy}
                        onCancel={(): void => setEditor(null)}
                        onSave={(_id, fields): void =>
                          void mutate(
                            (): Promise<void> => updateStory(story.id, fields),
                            'Story saved.',
                          )
                        }
                      />
                    ) : (
                      <>
                        <dl>
                          {starKeys.map((key): React.JSX.Element | null =>
                            story[key] ? (
                              <React.Fragment key={key}>
                                <dt>{starFields[key]}</dt>
                                <dd>{story[key]}</dd>
                              </React.Fragment>
                            ) : null,
                          )}
                        </dl>
                        {story.evidence.length > 0 && (
                          <div>
                            <p>
                              Excerpts from the saved experience used for the
                              original proposal:
                            </p>
                            <ul>
                              {story.evidence.map(
                                (excerpt, index): React.JSX.Element => (
                                  <li key={index}>{excerpt}</li>
                                ),
                              )}
                            </ul>
                          </div>
                        )}
                        <div className="profile-actions">
                          <Button
                            variant="secondary"
                            disabled={busy || editor !== null}
                            onClick={(): void => setEditor(story)}
                          >
                            Edit story
                          </Button>
                          {story.verificationStatus === 'unconfirmed' && (
                            <Button
                              disabled={busy || editor !== null}
                              onClick={(): void =>
                                void mutate(
                                  (): Promise<void> => confirmStory(story.id),
                                  'Story confirmed.',
                                )
                              }
                            >
                              Confirm story
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            disabled={busy || editor !== null}
                            onClick={(): void => {
                              if (window.confirm(`Delete ${story.title}?`))
                                void mutate(
                                  (): Promise<void> => deleteStory(story.id),
                                  'Story deleted.',
                                );
                            }}
                          >
                            Delete story
                          </Button>
                        </div>
                      </>
                    )}
                  </details>
                ),
              )}
          </section>
        ),
      )}
    </Card>
  );
}

function StoryEditor({
  story,
  experiences,
  busy,
  onSave,
  onCancel,
}: {
  story?: ExperienceStory;
  experiences: Experience[];
  busy: boolean;
  onSave: (id: string, fields: StoryFields) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const [error, setError] = useState('');

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const read = (name: string): string => String(form.get(name) ?? '').trim();
    const fields = {
      title: read('title'),
      situation: read('situation') || null,
      task: read('task') || null,
      action: read('action') || null,
      result: read('result') || null,
    };
    if (!fields.title || !hasStoryDetails(fields)) {
      setError('Enter a title and at least one STAR field.');
      return;
    }

    setError('');
    onSave(story?.experienceId ?? read('experience'), fields);
  }

  return (
    <form className="profile-form profile-story-form" onSubmit={submit}>
      {!story && (
        <label>
          Experience
          <select name="experience" defaultValue="" required>
            <option value="" disabled>
              Select an experience
            </option>
            {experiences.map(
              (item): React.JSX.Element => (
                <option key={item.id} value={item.id}>
                  {experienceLabel(item)}
                </option>
              ),
            )}
          </select>
        </label>
      )}
      <label>
        Title
        <input
          name="title"
          required
          maxLength={200}
          defaultValue={story?.title}
        />
      </label>
      {starKeys.map(
        (key): React.JSX.Element => (
          <label key={key}>
            {starFields[key]}
            <textarea
              name={key}
              rows={2}
              maxLength={2000}
              defaultValue={story?.[key] ?? ''}
            />
          </label>
        ),
      )}
      {error && <p role="alert">{error}</p>}
      <div className="profile-actions">
        <Button type="submit" disabled={busy}>
          Save story
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
