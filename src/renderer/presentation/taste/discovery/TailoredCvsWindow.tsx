import { companyName } from './roleCard';
import { Download, Eye, FileText, RotateCw, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { TailoredCv } from '../../../../shared/contracts';
import { exportDocument, openDocument } from '../../../api';
import { RoleCardDialog } from './RoleCardDialog';
import './TailoredCvsWindow.css';
import { StageOverlay } from '../Stage';

const FAILED: Record<string, string> = {
  no_base_cv: 'Add your CV in Profile first, then try again 📄',
  interrupted: 'This one got interrupted. Try again?',
};

/**
 * The "Tailored CVs" folder, opened: every CV written for a role, with
 * the ones still being written; View CV opens it, See role brings back
 * the role's card, and each saves as PDF or Word.
 */
export function TailoredCvsWindow({
  items,
  onClose,
  onRetry,
}: {
  items: TailoredCv[];
  onClose: () => void;
  onRetry: (opportunityId: string) => void;
}) {
  const [status, setStatus] = useState<string | null>(null);
  // The role whose card is open over the folder.
  const [role, setRole] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !role) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, role]);

  const act = async (work: () => Promise<unknown>, done?: string) => {
    setStatus(null);
    try {
      await work();
      if (done) setStatus(done);
    } catch {
      setStatus('That didn’t work. Try again?');
    }
  };

  const save = (id: string | null, kind: string) =>
    id &&
    void act(async () => {
      if (await exportDocument(id)) setStatus(`Saved your ${kind} ✨`);
    });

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

          {items.length === 0 ? (
            <p className="taste-cvs-empty">
              Hit Generate CV on a role and it’ll land here ✨
            </p>
          ) : (
            <ul className="taste-cvs-list" aria-label="Your tailored CVs">
              {items.map((item) => (
                <li key={item.id} data-status={item.status}>
                  <div className="taste-cvs-name">
                    <strong>{item.roleTitle}</strong>
                    <span>
                      {companyName(item.company) ?? 'Unknown company'}
                    </span>
                    <button
                      type="button"
                      className="taste-cvs-see-role"
                      aria-label={`See the role: ${item.roleTitle}`}
                      onClick={() => setRole(item.opportunityId)}
                    >
                      <Eye aria-hidden="true" /> See role
                    </button>
                  </div>
                  {item.status === 'writing' && (
                    <p className="taste-cvs-writing" role="status">
                      <span aria-hidden="true" /> Writing it for you…
                    </p>
                  )}
                  {/* Not written (or its files are missing): only Try again. */}
                  {(item.status === 'failed' ||
                    (item.status === 'ready' && !item.pdfDocumentId)) && (
                    <div className="taste-cvs-actions">
                      <p className="taste-cvs-failed">
                        {item.status === 'ready'
                          ? 'This CV’s files went missing. Try again?'
                          : (FAILED[item.errorCode ?? ''] ??
                            'Something went wrong writing this one.')}
                      </p>
                      <button
                        type="button"
                        onClick={() => onRetry(item.opportunityId)}
                      >
                        <RotateCw aria-hidden="true" /> Try again
                      </button>
                    </div>
                  )}
                  {item.status === 'ready' && item.pdfDocumentId && (
                    <div className="taste-cvs-actions">
                      <button
                        type="button"
                        aria-label={`View the CV for ${item.roleTitle}`}
                        onClick={() =>
                          item.pdfDocumentId &&
                          void act(() => openDocument(item.pdfDocumentId!))
                        }
                      >
                        <FileText aria-hidden="true" /> View CV
                      </button>
                      <button
                        type="button"
                        className="taste-cvs-main"
                        aria-label={`Download the PDF for ${item.roleTitle}`}
                        onClick={() => save(item.pdfDocumentId, 'PDF')}
                      >
                        <Download aria-hidden="true" /> PDF
                      </button>
                      {item.docxDocumentId && (
                        <button
                          type="button"
                          aria-label={`Download the Word file for ${item.roleTitle}`}
                          onClick={() => save(item.docxDocumentId, 'Word file')}
                        >
                          <Download aria-hidden="true" /> Word
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {role && (
            <RoleCardDialog
              opportunityId={role}
              onClose={() => setRole(null)}
            />
          )}

          <footer className="taste-cvs-footer" role="status">
            {status ??
              'Each CV is written for its role, from your CV and what you’ve told us.'}
          </footer>
        </section>
      </div>
    </StageOverlay>
  );
}
