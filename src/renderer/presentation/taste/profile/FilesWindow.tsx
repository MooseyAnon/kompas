import {
  ArrowLeft,
  ArrowUp,
  ExternalLink,
  Minus,
  Plus,
  Square,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  exportDocument,
  getReviewOpportunity,
  importDocument,
  listDocuments,
  listTailoredCvs,
  openDocument,
  removeDocument,
} from '../../../api';
import type {
  Document,
  DocumentCategory,
} from '../../../../shared/contracts/documents';
import './FilesWindow.css';
import { StageOverlay } from '../Stage';

type Folder = 'all' | DocumentCategory;

const FOLDERS: { id: Folder; name: string; icon: string }[] = [
  { id: 'all', name: 'Your files', icon: '🫛' },
  { id: 'cv', name: 'CVs', icon: '📄' },
  { id: 'cover_letter', name: 'Cover letters', icon: '💌' },
  { id: 'other', name: 'Other stuff', icon: '📦' },
];

const TYPE_NAMES: Record<string, string> = {
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    'Word',
};

/** What a file was made for: the company, and the job ad to open. */
type MadeFor = { company: string | null; jobUrl: string | null };

/**
 * Tailored CVs know their role: its company, and the job ad's address
 * (the verified posting, else where it was found).
 */
async function loadMadeFor(): Promise<Map<string, MadeFor>> {
  const made = new Map<string, MadeFor>();
  const cvs = await listTailoredCvs();
  const urls = new Map<string, string | null>();
  await Promise.all(
    [...new Set(cvs.map((cv) => cv.opportunityId))].map(async (id) => {
      try {
        const role = await getReviewOpportunity(id);
        urls.set(
          id,
          role.canonicalUrl ?? role.sources[0]?.discoveredUrl ?? null,
        );
      } catch {
        urls.set(id, null);
      }
    }),
  );
  for (const cv of cvs) {
    const info = {
      company: cv.company,
      jobUrl: urls.get(cv.opportunityId) ?? null,
    };
    if (cv.pdfDocumentId) made.set(cv.pdfDocumentId, info);
    if (cv.docxDocumentId) made.set(cv.docxDocumentId, info);
  }
  return made;
}

/** Only plain web addresses become links. */
const webLink = (url: string | null) =>
  url && /^https?:\/\//i.test(url) ? url : null;

function folderOf(id: Folder) {
  return FOLDERS.find((folder) => folder.id === id) ?? FOLDERS[0];
}

function typeName(mediaType: string): string {
  return TYPE_NAMES[mediaType] ?? 'File';
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function dateText(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
}

/**
 * "Your files" as an old-school desktop file explorer, in Taste colours:
 * a folder tree of document kinds, and every file with View (a PDF) or
 * Edit (a Word file), each opening in its own app, Download, and Delete
 * (asks first, in the window). CVs made for a role show its company and
 * a link to the job ad.
 */
export function FilesWindow({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged: () => void;
}) {
  const [files, setFiles] = useState<Document[] | null>(null);
  const [madeFor, setMadeFor] = useState<Map<string, MadeFor>>(new Map());
  const [folder, setFolder] = useState<Folder>('all');
  const [history, setHistory] = useState<Folder[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [big, setBig] = useState(false);

  const load = useCallback(async () => {
    try {
      setFiles(await listDocuments());
    } catch {
      setStatus('Your files couldn’t be loaded 😭');
      setFiles([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let current = true;
    loadMadeFor().then(
      (made) => current && setMadeFor(made),
      () => undefined,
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

  const go = (next: Folder) => {
    if (next === folder) return;
    setHistory((past) => [...past, folder]);
    setFolder(next);
    setConfirming(null);
  };

  const back = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory((past) => past.slice(0, -1));
    setFolder(previous);
  };

  const add = async () => {
    setStatus(null);
    try {
      const result = await importDocument(folder === 'all' ? 'other' : folder);
      if (result.cancelled) return;
      setStatus(`Added ${result.item.originalName} ✨`);
      await load();
      onChanged();
    } catch {
      setStatus('That file couldn’t be added. PDF or Word only 🙏');
    }
  };

  const open = async (file: Document) => {
    setStatus(null);
    try {
      await openDocument(file.id);
    } catch {
      setStatus(`${file.originalName} couldn’t be opened.`);
    }
  };

  const saveCopy = async (file: Document) => {
    setStatus(null);
    try {
      if (await exportDocument(file.id))
        setStatus(`Downloaded ${file.originalName} ✨`);
    } catch {
      setStatus(`${file.originalName} couldn’t be downloaded.`);
    }
  };

  const remove = async (file: Document) => {
    setConfirming(null);
    try {
      await removeDocument(file.id);
      setStatus(`Binned ${file.originalName} 🗑️`);
      await load();
      onChanged();
    } catch {
      setStatus(`${file.originalName} couldn’t be deleted.`);
    }
  };

  const shown =
    files?.filter((file) => folder === 'all' || file.category === folder) ?? [];
  const current = folderOf(folder);

  return (
    <StageOverlay>
      <div className="taste-files-backdrop" onClick={onClose}>
        <section
          className="taste-xp"
          role="dialog"
          aria-modal="true"
          aria-label="Your files"
          data-big={big || undefined}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="taste-xp-title">
            <span aria-hidden="true">{current.icon}</span>
            <h2>{current.name}</h2>
            <div className="taste-xp-window-buttons">
              <button type="button" aria-label="Minimise" onClick={onClose}>
                <Minus aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={big ? 'Restore' : 'Maximise'}
                onClick={() => setBig(!big)}
              >
                <Square aria-hidden="true" />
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

          <div className="taste-xp-menu" aria-hidden="true">
            <span>File</span>
            <span>Edit</span>
            <span>View</span>
            <span>Favourites</span>
            <span>Tools</span>
            <span>Help</span>
          </div>

          <div className="taste-xp-toolbar">
            <button
              type="button"
              disabled={!history.length}
              onClick={back}
              aria-label="Back"
            >
              <ArrowLeft aria-hidden="true" />
              Back
            </button>
            <button
              type="button"
              disabled={folder === 'all'}
              onClick={() => go('all')}
              aria-label="Up"
            >
              <ArrowUp aria-hidden="true" />
            </button>
            <span className="taste-xp-divider" aria-hidden="true" />
            <button type="button" onClick={() => void add()}>
              <Plus aria-hidden="true" />
              Add a file
            </button>
          </div>

          <div className="taste-xp-address">
            <span>Address</span>
            <p>
              {'C:\\Kompas\\Your files'}
              {folder !== 'all' && `\\${current.name}`}
            </p>
          </div>

          <div className="taste-xp-body">
            <nav className="taste-xp-tree" aria-label="Folders">
              <p>Folders</p>
              <ul>
                {FOLDERS.map((item) => {
                  const count =
                    item.id === 'all'
                      ? (files?.length ?? 0)
                      : (files?.filter((file) => file.category === item.id)
                          .length ?? 0);
                  return (
                    <li
                      key={item.id}
                      data-child={item.id !== 'all' || undefined}
                    >
                      <button
                        type="button"
                        aria-current={folder === item.id || undefined}
                        onClick={() => go(item.id)}
                      >
                        <span aria-hidden="true">{item.icon}</span>
                        {item.name}
                        <small>{count}</small>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="taste-xp-list">
              <div className="taste-xp-row taste-xp-head" aria-hidden="true">
                <span>Name</span>
                <span>Company</span>
                <span>Job ad</span>
                <span>Type</span>
                <span>Added</span>
                <span />
              </div>
              {files === null ? (
                <p className="taste-xp-empty" role="status">
                  Opening your files…
                </p>
              ) : shown.length === 0 ? (
                <p className="taste-xp-empty">
                  Nothing in here yet. Add a file ✨
                </p>
              ) : (
                <ul aria-label={`Files in ${current.name}`}>
                  {shown.map((file) => {
                    const made = madeFor.get(file.id);
                    const jobUrl = webLink(made?.jobUrl ?? null);
                    // A PDF can only be looked at; a Word file can be changed.
                    const canEdit = typeName(file.mediaType) === 'Word';
                    return (
                      <li key={file.id} className="taste-xp-row">
                        <span className="taste-xp-name">
                          <span
                            className="taste-xp-icon"
                            data-type={typeName(file.mediaType)}
                            aria-hidden="true"
                          >
                            {typeName(file.mediaType) === 'Word' ? 'W' : 'PDF'}
                          </span>
                          <span title={sizeText(file.sizeBytes)}>
                            {file.originalName}
                          </span>
                        </span>
                        <span className="taste-xp-company">
                          {made?.company ?? '—'}
                        </span>
                        <span>
                          {jobUrl ? (
                            <a
                              className="taste-xp-link"
                              href={jobUrl}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open the job ad for ${file.originalName}`}
                            >
                              Open
                              <ExternalLink aria-hidden="true" />
                            </a>
                          ) : (
                            '—'
                          )}
                        </span>
                        <span>{typeName(file.mediaType)}</span>
                        <span>{dateText(file.createdAt)}</span>
                        <span className="taste-xp-actions">
                          {confirming === file.id ? (
                            <>
                              <em>Delete for good?</em>
                              <button
                                type="button"
                                className="taste-xp-danger"
                                onClick={() => void remove(file)}
                              >
                                Yes
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirming(null)}
                              >
                                No
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                aria-label={`${canEdit ? 'Edit' : 'View'} ${file.originalName}`}
                                onClick={() => void open(file)}
                              >
                                {canEdit ? 'Edit' : 'View'}
                              </button>
                              <button
                                type="button"
                                aria-label={`Download ${file.originalName}`}
                                onClick={() => void saveCopy(file)}
                              >
                                Download
                              </button>
                              <button
                                type="button"
                                className="taste-xp-danger"
                                aria-label={`Delete ${file.originalName}`}
                                onClick={() => setConfirming(file.id)}
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          <footer className="taste-xp-status" role="status">
            <span>
              {shown.length} object{shown.length === 1 ? '' : 's'}
            </span>
            {status && <span>{status}</span>}
          </footer>
        </section>
      </div>
    </StageOverlay>
  );
}
