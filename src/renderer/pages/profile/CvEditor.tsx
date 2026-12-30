import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Document } from '../../../shared/contracts';
import {
  cvSnapshotSchema,
  type CvContent,
  type CvSnapshot,
  type CvTemplateMetadata,
} from '../../../shared/contracts/cv';
import { previewCv, saveGeneratedCv } from '../../api';
import { Button } from '../../presentation/components/Button';
import {
  CV_ENTRY_SECTIONS,
  CV_PERSONAL_FIELDS,
  CvContact,
  CvEntries,
  CvText,
  CvTextList,
} from './CvFields';
import { errorText } from './editors';
import './CvEditor.css';

function optionalText(value?: string): string | undefined {
  return value?.trim() ? value : undefined;
}

function prepareSnapshot(
  draft: CvSnapshot,
): ReturnType<typeof cvSnapshotSchema.safeParse> {
  const { personal, summary } = draft.content;
  const content: CvContent = {
    ...draft.content,
    summary: optionalText(summary),
  };
  if (personal) {
    content.personal = Object.fromEntries(
      CV_PERSONAL_FIELDS.map(([key]): [string, string | undefined] => [
        key,
        optionalText(personal[key]),
      ]),
    );
  }

  for (const [key] of CV_ENTRY_SECTIONS) {
    content[key] = content[key]?.map((entry): typeof entry => ({
      ...entry,
      organisation: optionalText(entry.organisation),
      startDate: optionalText(entry.startDate),
      endDate: optionalText(entry.endDate),
    }));
  }

  return cvSnapshotSchema.safeParse({ ...draft, content });
}

type PreviewResult = { html: string } | { error: string };

function validationLabel(path: PropertyKey[]): string {
  const [section, field, detail, index] = path.map(String);
  if (section === 'displayName') return 'Document name';
  if (field === 'personal') {
    return (
      CV_PERSONAL_FIELDS.find(([key]): boolean => key === detail)?.[1] ??
      'Name and contact'
    );
  }
  const entry = CV_ENTRY_SECTIONS.find(([key]): boolean => key === field);
  if (entry && detail !== undefined) {
    const label = `${entry[2]} ${Number(detail) + 1}`;
    if (index === 'startDate') return `${label}, start date`;
    if (index === 'endDate') return `${label}, end date`;
    if (index === 'title') return `${label}, title`;
    if (index === 'organisation') return `${label}, organisation`;
    if (index === 'bullets') return `${label}, bullet ${Number(path[4]) + 1}`;
    return label;
  }
  if (field === 'skills')
    return detail === undefined ? 'Skills' : `Skill ${Number(detail) + 1}`;
  if (field === 'summary') return 'Summary';
  return 'CV';
}

function Preview({
  snapshot,
}: {
  snapshot: CvSnapshot | null;
}): React.JSX.Element {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    snapshot: CvSnapshot;
    attempt: number;
    value: PreviewResult;
  }>();

  useEffect((): (() => void) | undefined => {
    if (!snapshot) return;
    let active = true;
    const finish = (value: PreviewResult): void => {
      if (active) setResult({ snapshot, attempt, value });
    };
    const timer = window.setTimeout((): void => {
      void previewCv(snapshot).then(finish, (error: unknown): void =>
        finish({ error: errorText(error) }),
      );
    }, 180);

    return (): void => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [snapshot, attempt]);

  const current =
    result?.snapshot === snapshot && result.attempt === attempt
      ? result.value
      : undefined;

  return (
    <section className="cv-preview" aria-labelledby="cv-preview-heading">
      <h3 id="cv-preview-heading">Preview</h3>
      <p>Continuous view. The exported PDF uses A4 page breaks.</p>
      {!snapshot ? (
        <p>Correct the validation issue to preview.</p>
      ) : !current ? (
        <p role="status">Updating preview…</p>
      ) : 'error' in current ? (
        <>
          <p role="alert">Preview unavailable: {current.error}</p>
          <Button
            variant="secondary"
            onClick={(): void => setAttempt(attempt + 1)}
          >
            Retry preview
          </Button>
        </>
      ) : (
        <iframe title="CV preview" sandbox="" srcDoc={current.html} />
      )}
    </section>
  );
}

interface CvEditorProps {
  initialSnapshot: CvSnapshot;
  templates: CvTemplateMetadata[];
  asCopy?: boolean;
  backLabel?: string;
  onClose: () => void;
  onSaved: (document: Document) => void;
}

/** Edit any valid CV snapshot as a new managed artifact, regardless of origin. */
export function CvEditor({
  initialSnapshot,
  templates,
  asCopy,
  backLabel = 'Back to Documents',
  onClose,
  onSaved,
}: CvEditorProps): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [draft, setDraft] = useState(initialSnapshot);
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState('');
  const validated = useMemo(
    (): ReturnType<typeof prepareSnapshot> => prepareSnapshot(draft),
    [draft],
  );
  const dirty = JSON.stringify(draft) !== JSON.stringify(initialSnapshot);
  const issue = validated.error?.issues[0];
  const template = templates.find(({ id }): boolean => id === draft.templateId);

  useLayoutEffect((): (() => void) => {
    const element = dialog.current!;
    element.showModal();
    return (): void => element.close();
  }, []);

  useEffect((): (() => void) | undefined => {
    if (!dirty && !saving) return;
    function preventUnload(event: BeforeUnloadEvent): void {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', preventUnload);
    return (): void =>
      window.removeEventListener('beforeunload', preventUnload);
  }, [dirty, saving]);

  useLayoutEffect((): void => {
    if (discard) keepEditing.current?.focus();
  }, [discard]);

  function keepDraft(): void {
    setDiscard(false);
    requestAnimationFrame((): void => back.current?.focus());
  }

  function dismiss(): void {
    if (submitting.current) return;
    if (dirty) setDiscard(true);
    else onClose();
  }

  function update(patch: Partial<CvContent>): void {
    setDraft(
      (current): CvSnapshot => ({
        ...current,
        content: { ...current.content, ...patch },
      }),
    );
  }

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (submitting.current || discard || !validated.success) return;
    submitting.current = true;
    setSaving(true);
    setError('');

    let document: Document;
    try {
      document = await saveGeneratedCv(validated.data);
    } catch (cause) {
      setError(errorText(cause));
      return;
    } finally {
      submitting.current = false;
      setSaving(false);
    }
    onSaved(document);
  }

  return (
    <dialog
      ref={dialog}
      className="cv-editor"
      aria-labelledby="cv-editor-title"
      onCancel={(event): void => {
        event.preventDefault();
        if (discard) keepDraft();
        else dismiss();
      }}
    >
      <header className="cv-editor-header">
        <div>
          <h2 id="cv-editor-title">
            {asCopy ? 'Edit CV as a copy' : 'Create CV'}
          </h2>
          <p>Changes apply to this CV only.</p>
        </div>
        <Button
          ref={back}
          variant="secondary"
          disabled={saving || discard}
          onClick={dismiss}
        >
          {backLabel}
        </Button>
      </header>
      {discard && (
        <div
          role="group"
          aria-label="Discard unsaved changes"
          className="cv-discard"
        >
          <p>Discard unsaved changes to this CV?</p>
          <div className="profile-actions">
            <Button ref={keepEditing} variant="secondary" onClick={keepDraft}>
              Keep editing
            </Button>
            <Button onClick={onClose}>Discard changes</Button>
          </div>
        </div>
      )}
      <div className="cv-editor-grid" inert={discard}>
        <form
          className="profile-form cv-form"
          onSubmit={(event): void => {
            void save(event);
          }}
        >
          <fieldset disabled={saving} className="cv-form-fields">
            <CvText
              label="Document name (required)"
              value={draft.displayName}
              onChange={(displayName): void =>
                setDraft({ ...draft, displayName })
              }
            />
            <label>
              Template
              <select
                value={draft.templateId}
                onChange={(event): void => {
                  const selected = templates.find(
                    ({ id }): boolean => id === event.target.value,
                  );
                  if (selected) setDraft({ ...draft, templateId: selected.id });
                }}
              >
                {templates.map(
                  ({ id, displayName }): React.JSX.Element => (
                    <option key={id} value={id}>
                      {displayName}
                    </option>
                  ),
                )}
              </select>
            </label>
            {template?.description && <small>{template.description}</small>}
            <CvContact
              personal={draft.content.personal}
              onChange={(personal): void => update({ personal })}
            />
            <CvText
              label="Summary"
              value={draft.content.summary}
              multiline
              onChange={(summary): void => update({ summary })}
            />
            {CV_ENTRY_SECTIONS.map(
              (section): React.JSX.Element => (
                <CvEntries
                  key={section[0]}
                  section={section}
                  items={draft.content[section[0]] ?? []}
                  onChange={(items): void => update({ [section[0]]: items })}
                />
              ),
            )}
            <section>
              <h3>Skills</h3>
              <CvTextList
                items={draft.content.skills ?? []}
                label="Skill"
                onChange={(skills): void => update({ skills })}
              />
            </section>
          </fieldset>
          <footer className="cv-editor-footer">
            {issue && (
              <p role="status">
                {validationLabel(issue.path)}: {issue.message}
              </p>
            )}
            {error && <p role="alert">Could not save CV: {error}</p>}
            {saving && <p role="status">Generating and saving PDF…</p>}
            <Button type="submit" disabled={!validated.success || saving}>
              {asCopy ? 'Save as new CV' : 'Save CV'}
            </Button>
          </footer>
        </form>
        <Preview snapshot={validated.data ?? null} />
      </div>
    </dialog>
  );
}
