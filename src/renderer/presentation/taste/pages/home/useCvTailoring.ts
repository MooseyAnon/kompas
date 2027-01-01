import { useCallback, useEffect, useRef, useState } from 'react';
import type { Document } from '../../../../../shared/contracts';
import type {
  CvSnapshot,
  CvTemplateMetadata,
} from '../../../../../shared/contracts/cv';
import type {
  CvTailoringProgress,
  CvTailoringTarget,
} from '../../../../../shared/contracts/cv-tailoring';
import {
  ApiError,
  cancelCvTailoring,
  finishCvTailoring,
  getCvTailoring,
  listCvTemplates,
  listDocuments,
  listGeneratedCvIds,
  retryCvTailoring,
  startCvTailoring,
} from '../../../../api';

/** The role a CV is being tailored to. */
export type TailoringRole = {
  title: string;
  company: string | null;
  target: CvTailoringTarget;
};

/** The one CV being tailored (Kompas writes one at a time). */
export type TailoringRun = {
  role: TailoringRole;
  progress: CvTailoringProgress | null;
  error: string | null;
};

/** A finished draft, open in the editor to check and save. */
export type CvDraft = {
  snapshot: CvSnapshot;
  templates: CvTemplateMetadata[];
};

/**
 * How often to check on the run. Checking also keeps it alive: a run
 * nobody asks about for two minutes is let go.
 */
const POLL_MS = 1000;

/** "Product Designer – Monzo", the draft's document name. */
function draftName(role: TailoringRole): string {
  return role.company ? `${role.title} – ${role.company}` : role.title;
}

function messageOf(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : 'That didn’t work. Try again?';
}

function release(runId: string): void {
  // If the app is closing, the main process lets the run go by itself.
  void cancelCvTailoring(runId).catch(() => undefined);
}

/** Generated CVs, newest first. */
async function generatedCvs(): Promise<Document[]> {
  const [ids, documents] = await Promise.all([
    listGeneratedCvIds(),
    listDocuments(),
  ]);
  const generated = new Set(ids);
  return documents
    .filter((document) => generated.has(document.id))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

/**
 * CV tailoring for Taste, on the CV tailoring service: start one for a
 * saved role, follow it, retry failed entries, then open the draft to
 * check and save. Saved CVs are listed with the generated CVs.
 */
export function useCvTailoring() {
  const [saved, setSaved] = useState<Document[]>([]);
  const [run, setRun] = useState<TailoringRun | null>(null);
  const [draft, setDraft] = useState<CvDraft | null>(null);
  const runId = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setSaved(await generatedCvs());
    } catch {
      // Keep what we last saw; the next look may work.
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Leaving the page lets the run go.
  useEffect(
    () => () => {
      if (runId.current) release(runId.current);
    },
    [],
  );

  const activeId = run?.progress?.runId ?? null;
  useEffect(() => {
    if (!activeId) return;

    const timer = window.setInterval(async () => {
      try {
        const progress = await getCvTailoring(activeId);
        if (runId.current !== activeId) return;
        setRun((known) => known && { ...known, progress });
      } catch (error) {
        if (runId.current !== activeId) return;
        runId.current = null;
        setRun((known) => known && { ...known, error: messageOf(error) });
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [activeId]);

  const start = useCallback(async (role: TailoringRole) => {
    if (runId.current) return;

    setRun({ role, progress: null, error: null });
    try {
      const progress = await startCvTailoring(role.target);
      runId.current = progress.runId;
      setRun({ role, progress, error: null });
    } catch (error) {
      setRun({ role, progress: null, error: messageOf(error) });
    }
  }, []);

  const retry = useCallback(async () => {
    const id = runId.current;
    if (!id) return;

    try {
      const progress = await retryCvTailoring(id);
      setRun((known) => known && { ...known, progress, error: null });
    } catch (error) {
      setRun((known) => known && { ...known, error: messageOf(error) });
    }
  }, []);

  /** Ends the run and opens its draft (failed entries keep their bullets). */
  const review = useCallback(async () => {
    const id = runId.current;
    const role = run?.role;
    const failed = (run?.progress?.failed ?? 0) > 0;
    if (!id || !role) return;

    try {
      const templates = await listCvTemplates();
      const snapshot = await finishCvTailoring(id, failed);
      runId.current = null;
      setRun(null);
      setDraft({
        snapshot: { ...snapshot, displayName: draftName(role) },
        templates,
      });
    } catch (error) {
      setRun((known) => known && { ...known, error: messageOf(error) });
    }
  }, [run]);

  const cancel = useCallback(() => {
    if (runId.current) release(runId.current);
    runId.current = null;
    setRun(null);
  }, []);

  /** The draft was saved (or put away): back to the list. */
  const closeDraft = useCallback(() => {
    setDraft(null);
    void refresh();
  }, [refresh]);

  return { saved, run, draft, start, retry, review, cancel, closeDraft };
}
