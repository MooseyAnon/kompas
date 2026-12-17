import React, { useEffect, useRef, useState } from 'react';
import {
  listEmailsRequestSchema,
  searchEmailsRequestSchema,
  type EmailFolder,
  type EmailMessage,
  type EmailPage,
} from '../../../../shared/contracts/email';
import { Button } from '../../../presentation/components/Button';
import { errorText } from '../shared';
import { emailApi } from './email-api';

const PAGE_SIZE = 10;
const filters = [
  ['receivedAfter', 'Received from (ISO timestamp)'],
  ['receivedBefore', 'Received before (ISO timestamp)'],
  ['from', 'Sender address'],
  ['to', 'Recipient address'],
  ['subject', 'Subject contains'],
  ['body', 'Body contains'],
  ['query', 'Free text'],
] as const;
type Filter = (typeof filters)[number][0];
type Mode = 'list' | 'search';

export function EmailDiagnostics({ accountId }: { accountId: string }) {
  const [folders, setFolders] = useState<EmailFolder[]>([]);
  const [folderId, setFolderId] = useState('');
  const [query, setQuery] = useState<Partial<Record<Filter, string>>>({});
  const [page, setPage] = useState<{ mode: Mode; data: EmailPage }>();
  const [message, setMessage] = useState<EmailMessage>();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const sequence = useRef(0);
  const active = useRef(false);

  useEffect(
    () => () => {
      ++sequence.current;
    },
    [],
  );

  function clearResults() {
    ++sequence.current;
    active.current = false;
    setPending(false);
    setPage(undefined);
    setMessage(undefined);
    setFeedback(undefined);
  }

  async function run<T>(load: () => Promise<T>, show: (data: T) => void) {
    if (active.current) return;
    const id = ++sequence.current;
    active.current = true;
    setPending(true);
    setFeedback(undefined);
    try {
      const data = await load();
      if (id === sequence.current) show(data);
    } catch (error) {
      if (id === sequence.current) {
        setFeedback({
          text: errorText(error, 'Email request failed. Try again.'),
          error: true,
        });
      }
    } finally {
      if (id === sequence.current) {
        active.current = false;
        setPending(false);
      }
    }
  }

  function discoverFolders() {
    void run(
      () => emailApi.folders(accountId),
      (items) => {
        const selectable = items.filter((folder) => folder.selectable);
        setFolders(selectable);

        if (folderId && !selectable.some((folder) => folder.id === folderId)) {
          setFolderId('');
          setPage(undefined);
          setMessage(undefined);
        }

        setFeedback({ text: 'Folder list updated.' });
      },
    );
  }

  function retrieve(mode: Mode, cursor?: string) {
    if (active.current) return;
    if (!cursor) setPage(undefined);
    setMessage(undefined);

    const base = {
      accountId,
      limit: PAGE_SIZE,
      cursor,
      folderId: folderId || undefined,
      receivedAfter: query.receivedAfter?.trim() || undefined,
      receivedBefore: query.receivedBefore?.trim() || undefined,
    };
    const searchFilters = {
      from: query.from?.trim() || undefined,
      to: query.to?.trim() || undefined,
      subject: query.subject?.trim() || undefined,
      body: query.body?.trim() || undefined,
      query: query.query?.trim() || undefined,
    };
    const parsed =
      mode === 'list'
        ? listEmailsRequestSchema.safeParse(base)
        : searchEmailsRequestSchema.safeParse({ ...base, ...searchFilters });

    if (!parsed.success) {
      setFeedback({
        text: 'Check the timestamp range and include at least one filter or explicit folder for search.',
        error: true,
      });
      return;
    }

    void run(
      () => emailApi[mode](parsed.data),
      (data) => setPage({ mode, data }),
    );
  }

  function readMessage(messageId: string) {
    setMessage(undefined);
    void run(() => emailApi.read({ accountId, messageId }), setMessage);
  }

  return (
    <section className="email-diagnostics" aria-label="Email retrieval test">
      <h3>Retrieval test</h3>
      <div className="email-actions">
        <Button
          variant="secondary"
          disabled={pending}
          onClick={discoverFolders}
        >
          Discover folders
        </Button>
        <label>
          Folder
          <select
            value={folderId}
            onChange={(event) => {
              clearResults();
              setFolderId(event.target.value);
            }}
          >
            <option value="">Inbox (default)</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        Use a timezone in dates, for example <code>2026-12-17T13:00:00Z</code>.
        List uses folder and dates only.
      </p>
      <div className="email-grid">
        {filters.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              value={query[key] ?? ''}
              maxLength={1024}
              onChange={(event) => {
                clearResults();
                setQuery({ ...query, [key]: event.target.value });
              }}
            />
          </label>
        ))}
      </div>
      <div className="email-actions">
        <Button
          variant="secondary"
          onClick={() => retrieve('list')}
          disabled={pending}
        >
          List messages
        </Button>
        <Button
          variant="secondary"
          onClick={() => retrieve('search')}
          disabled={pending}
        >
          Search messages
        </Button>
      </div>
      {pending && <p role="status">Working…</p>}
      {feedback && (
        <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>
      )}
      {page && (
        <>
          {page.data.items.length === 0 ? (
            <p>No messages on this page.</p>
          ) : (
            <ul className="email-results">
              {page.data.items.map((item) => (
                <li key={item.id}>
                  <Button
                    variant="ghost"
                    disabled={pending}
                    onClick={() => readMessage(item.id)}
                  >
                    {item.subject || '(No subject)'}
                  </Button>
                  <span>
                    {item.from?.address ?? 'Unknown sender'} ·{' '}
                    {new Date(item.receivedAt).toLocaleString()} ·{' '}
                    {item.isRead ? 'Read' : 'Unread'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {page.data.nextCursor && (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() =>
                retrieve(page.mode, page.data.nextCursor ?? undefined)
              }
            >
              Next page
            </Button>
          )}
        </>
      )}
      {message && (
        <article aria-label="Message text">
          <h4>{message.subject || '(No subject)'}</h4>
          <pre>{message.bodyText || '(No text body)'}</pre>
          {message.attachments.length > 0 && (
            <>
              <h4>Attachments (details only)</h4>
              <ul>
                {message.attachments.map((file) => (
                  <li key={file.id}>
                    {[
                      file.filename,
                      file.mimeType,
                      file.sizeBytes === undefined
                        ? undefined
                        : `${file.sizeBytes} bytes`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </li>
                ))}
              </ul>
            </>
          )}
        </article>
      )}
    </section>
  );
}
