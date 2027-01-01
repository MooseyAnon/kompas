import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ApplicationDetail,
  ApplicationNote,
} from '../../../../../../shared/contracts/applications';
import {
  createApplicationNote,
  removeApplicationNote,
  updateApplicationNote,
} from '../../../../../api';

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

/** The dialog's "Your notes": the person's own note, not one on a stage. */
function ownNote(detail: ApplicationDetail | null): ApplicationNote | null {
  return (
    detail?.notes.find(
      (note) => note.source === 'self_reported' && note.stageEventId === null,
    ) ?? null
  );
}

/**
 * One free-text note per application, saved when you leave the box (or
 * the application). Emptying it removes the note.
 */
export function useApplicationNote(detail: ApplicationDetail | null) {
  const [text, setText] = useState('');
  const [state, setState] = useState<SaveState>('idle');
  const stored = useRef<ApplicationNote | null>(null);
  const applicationId = detail?.application.id ?? null;

  useEffect(() => {
    stored.current = ownNote(detail);
    setText(stored.current?.body ?? '');
    setState('idle');
  }, [detail]);

  const save = useCallback(async () => {
    if (!applicationId) return;

    const body = text.trim();
    const note = stored.current;
    if (body === (note?.body ?? '').trim()) return;

    setState('saving');
    try {
      if (note && !body) {
        await removeApplicationNote(applicationId, note.id);
        stored.current = null;
      } else if (note) {
        stored.current = await updateApplicationNote(applicationId, note.id, {
          body,
        });
      } else {
        stored.current = await createApplicationNote({
          applicationId,
          body,
          source: 'self_reported',
        });
      }
      setState('saved');
    } catch {
      setState('failed');
    }
  }, [applicationId, text]);

  return { text, setText, state, save };
}
