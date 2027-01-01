import { Download, FileText, RotateCw, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { Document } from '../../../../../shared/contracts';
import { exportGeneratedCv, openDocument } from '../../../../api';
import { StageOverlay } from '../../Stage';
import type { TailoringRun } from './useCvTailoring';
import './TailoredCvsWindow.css';

/** "Rewriting your bullets · 2 of 4". */
function progressLine(run: TailoringRun): string {
  const { progress } = run;
  if (!progress || progress.phase === 'preparing')
    return 'Getting ready to write it…';

  const where = `${progress.current} of ${progress.total}`;
  switch (progress.phase) {
    case 'queued':
      return `Waiting its turn · ${where}`;
    case 'selecting':
      return `Picking your best evidence · ${where}`;
    case 'rewriting':
      return `Rewriting your bullets · ${where}`;
    case 'review':
      return progress.total === 0
        ? 'Nothing to tailor yet: your CV is ready to check as it is.'
        : `${progress.rewritten} rewritten · ${progress.unchanged} kept · ` +
            `${progress.failed} didn’t work`;
  }
}

const createdOn = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });

/**
 * The "Tailored CVs" folder, opened: the CV being written for a role (with
 * its progress, then Check & save), and every CV saved so far, each to
 * view or download as PDF.
 */
export function TailoredCvsWindow({
  run,
  saved,
  onRetry,
  onReview,
  onCancel,
  onClose,
}: {
  run: TailoringRun | null;
  saved: Document[];
  onRetry: () => void;
  onReview: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const act = async (work: () => Promise<string | null>) => {
    setStatus(null);
    try {
      setStatus(await work());
    } catch {
      setStatus('That didn’t work. Try again?');
    }
  };

  const view = (id: string) =>
    void act(async () => {
      await openDocument(id);
      return null;
    });

  const download = (id: string) =>
    void act(async () => {
      const { cancelled } = await exportGeneratedCv(id);
      return cancelled ? null : 'Saved your PDF ✨';
    });

  const empty = !run && saved.length === 0;

  return (
    <StageOverlay>
      <div className="taste-cvs-backdrop" onClick={onClose}>
        <section
          className="taste-cvs"
          role="dialog"
          aria-modal="true"
          aria-label="Tailored CVs"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <header className="taste-cvs-title">
            <h2>TAILORED / CVS</h2>
            <button type="button" aria-label="Close" onClick={onClose}>
              <X aria-hidden="true" />
            </button>
          </header>

          {empty ? (
            <p className="taste-cvs-empty">
              Hit Generate CV on a role and it’ll land here ✨
            </p>
          ) : (
            <ul className="taste-cvs-list" aria-label="Your tailored CVs">
              {run && <RunRow run={run} {...{ onRetry, onReview, onCancel }} />}
              {saved.map((document) => (
                <li key={document.id} data-status="ready">
                  <div className="taste-cvs-name">
                    <strong>
                      {document.originalName.replace(/\.pdf$/i, '')}
                    </strong>
                    <span>Saved {createdOn(document.createdAt)}</span>
                  </div>
                  <div className="taste-cvs-actions">
                    <button
                      type="button"
                      aria-label={`View ${document.originalName}`}
                      onClick={() => view(document.id)}
                    >
                      <FileText aria-hidden="true" /> View CV
                    </button>
                    <button
                      type="button"
                      className="taste-cvs-main"
                      aria-label={`Download ${document.originalName}`}
                      onClick={() => download(document.id)}
                    >
                      <Download aria-hidden="true" /> PDF
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <footer className="taste-cvs-footer" role="status">
            {status ??
              'Each CV is tailored to its role from what your profile shows.'}
          </footer>
        </section>
      </div>
    </StageOverlay>
  );
}

/** The CV being written: progress, then retry, check or let it go. */
function RunRow({
  run,
  onRetry,
  onReview,
  onCancel,
}: {
  run: TailoringRun;
  onRetry: () => void;
  onReview: () => void;
  onCancel: () => void;
}) {
  const { role, progress, error } = run;
  const ready = progress?.phase === 'review';
  const failed = progress?.failed ?? 0;
  const state = error ? 'failed' : ready ? 'review' : 'writing';

  return (
    <li data-status={state}>
      <div className="taste-cvs-name">
        <strong>{role.title}</strong>
        <span>{role.company ?? 'Unknown company'}</span>
      </div>

      {!ready && !error && (
        <p className="taste-cvs-writing" role="status">
          <span aria-hidden="true" /> {progressLine(run)}
        </p>
      )}
      {ready && !error && (
        <p className="taste-cvs-writing">{progressLine(run)}</p>
      )}
      {error && <p className="taste-cvs-failed">{error}</p>}

      <div className="taste-cvs-actions">
        {ready && failed > 0 && (
          <button type="button" onClick={onRetry}>
            <RotateCw aria-hidden="true" /> Try those again
          </button>
        )}
        {ready && (
          <button type="button" className="taste-cvs-main" onClick={onReview}>
            <FileText aria-hidden="true" /> Check &amp; save
          </button>
        )}
        <button type="button" onClick={onCancel}>
          {error ? 'Dismiss' : 'Cancel'}
        </button>
      </div>
    </li>
  );
}
