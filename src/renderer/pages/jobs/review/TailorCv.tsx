import React, { useEffect, useRef, useState } from 'react';
import { Brain } from 'lucide-react';
import type {
  CvSnapshot,
  CvTemplateMetadata,
} from '../../../../shared/contracts/cv';
import type {
  CvTailoringIssue,
  CvTailoringProgress,
  CvTailoringTarget,
} from '../../../../shared/contracts/cv-tailoring';
import {
  ApiError,
  cancelCvTailoring,
  finishCvTailoring,
  getCvTailoring,
  listCvTemplates,
  retryCvTailoring,
  startCvTailoring,
} from '../../../api';
import { Button } from '../../../presentation/components/Button';
import { CvEditor } from '../../profile/CvEditor';

const POLL_MS = 500;

const issueCopy: Record<CvTailoringIssue, string> = {
  model: 'Select an installed model in Settings → Local AI, then retry.',
  limit:
    'The selected model could not fit the evidence and response in its context window.',
  inference:
    'The model did not complete some requests. You can retry the failed entries.',
  invalid_output:
    'Some responses could not be validated against the source evidence.',
  internal: 'Tailoring could not finish some entries.',
};

interface EditorSession {
  snapshot: CvSnapshot;
  templates: CvTemplateMetadata[];
}

function progressText(progress: CvTailoringProgress | null): string {
  if (!progress || progress.phase === 'preparing')
    return 'Preparing CV tailoring…';

  const position = `experience ${progress.current} of ${progress.total}`;
  switch (progress.phase) {
    case 'queued':
      return `Queued · ${position}`;
    case 'selecting':
      return `Selecting evidence · ${position}`;
    case 'rewriting':
      return `Rewriting bullets · ${position}`;
    case 'review':
      return `${progress.rewritten} rewritten · ${progress.unchanged} unchanged · ${progress.failed} failed`;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : 'Could not tailor this CV. Try again.';
}

function releaseRun(runId: string): void {
  // If IPC is already gone (navigation or window close), main expires the lease.
  void cancelCvTailoring(runId).catch((): void => {});
}

export function TailorCv({
  target,
}: {
  target: CvTailoringTarget;
}): React.JSX.Element {
  const [progress, setProgress] = useState<CvTailoringProgress | null>(null);
  const [editor, setEditor] = useState<EditorSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const runId = useRef<string | null>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const launch = useRef<HTMLButtonElement>(null);

  useEffect((): (() => void) => {
    mounted.current = true;
    return (): void => {
      mounted.current = false;
      if (runId.current) releaseRun(runId.current);
      runId.current = null;
    };
  }, []);

  const activeId = progress?.runId;
  useEffect((): (() => void) | undefined => {
    if (!activeId || busy) return;

    const id = activeId;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const current = (): boolean =>
      !stopped && runId.current === id && !pending.current;

    async function poll(): Promise<void> {
      try {
        const update = await getCvTailoring(id);
        if (!current()) return;
        setProgress(update);
      } catch (cause) {
        if (!current()) return;
        releaseRun(id);
        runId.current = null;
        setProgress(null);
        setError(errorMessage(cause));
        return;
      }

      timer = setTimeout((): void => {
        void poll();
      }, POLL_MS);
    }

    timer = setTimeout((): void => {
      void poll();
    }, POLL_MS);
    return (): void => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [activeId, busy]);

  async function perform(action: () => Promise<void>): Promise<void> {
    if (pending.current) return;

    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (cause) {
      if (mounted.current) setError(errorMessage(cause));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function start(): Promise<void> {
    return perform(async (): Promise<void> => {
      const update = await startCvTailoring(target);
      if (!mounted.current) {
        releaseRun(update.runId);
        return;
      }

      runId.current = update.runId;
      setProgress(update);
    });
  }

  function retry(id: string): Promise<void> {
    return perform(async (): Promise<void> => {
      const update = await retryCvTailoring(id);
      if (runId.current === id) setProgress(update);
    });
  }

  function finish(id: string, keepOriginal: boolean): Promise<void> {
    return perform(async (): Promise<void> => {
      const templates = await listCvTemplates();
      if (runId.current !== id) return;

      const snapshot = await finishCvTailoring(id, keepOriginal);
      if (runId.current !== id) return;

      runId.current = null;
      setProgress(null);
      setEditor({ snapshot, templates });
    });
  }

  function restoreFocus(): void {
    requestAnimationFrame((): void => launch.current?.focus());
  }

  function cancel(id: string): Promise<void> {
    return perform(async (): Promise<void> => {
      await cancelCvTailoring(id);
      if (runId.current !== id) return;

      runId.current = null;
      setProgress(null);
      setNotice('CV tailoring cancelled.');
      restoreFocus();
    });
  }

  const review = progress?.phase === 'review';
  return (
    <div className="jobs-tailoring">
      {!progress && (
        <Button
          ref={launch}
          disabled={busy || !!editor}
          onClick={(): void => {
            void start();
          }}
        >
          Tailor CV
        </Button>
      )}

      <div role="status" aria-live="polite">
        {(progress || (busy && !editor)) && (
          <p>
            {!review && <Brain size={17} aria-hidden="true" />}{' '}
            {progressText(progress)}
          </p>
        )}
        {notice && <p>{notice}</p>}
      </div>

      {review && progress.total === 0 && (
        <p>
          No confirmed work or project evidence to tailor. You can edit your
          original CV.
        </p>
      )}
      {review && progress.issue && <p>{issueCopy[progress.issue]}</p>}
      {error && <p role="alert">{error}</p>}

      {progress && (
        <div className="jobs-review-decision-actions">
          {review && progress.failed > 0 && (
            <Button
              disabled={busy}
              onClick={(): void => {
                void retry(progress.runId);
              }}
            >
              Retry failed entries
            </Button>
          )}
          {review && (
            <Button
              disabled={busy}
              onClick={(): void => {
                void finish(progress.runId, progress.failed > 0);
              }}
            >
              {progress.failed > 0
                ? 'Continue with original bullets for failures'
                : progress.rewritten > 0
                  ? 'Review CV draft'
                  : 'Edit original CV'}
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={busy}
            onClick={(): void => {
              void cancel(progress.runId);
            }}
          >
            Cancel tailoring
          </Button>
        </div>
      )}

      {editor && (
        <CvEditor
          initialSnapshot={editor.snapshot}
          templates={editor.templates}
          backLabel="Back to opportunity"
          onClose={(): void => {
            setEditor(null);
            restoreFocus();
          }}
          onSaved={(document): void => {
            setEditor(null);
            setNotice(
              `Saved ${document.originalName}. Find it in Profile → Documents.`,
            );
            restoreFocus();
          }}
        />
      )}
    </div>
  );
}
