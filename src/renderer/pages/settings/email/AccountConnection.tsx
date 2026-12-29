import React, { useEffect, useRef, useState } from 'react';
import type {
  EmailAccount,
  EmailAccountStatus,
} from '../../../../shared/contracts/email';
import { Button } from '../../../presentation/components/Button';
import { OUTLOOK_CONNECTOR_ID } from '../../../../shared/contracts/email-settings';
import { errorText } from '../shared';
import { emailApi } from './email-api';
import { EmailDiagnostics } from './EmailDiagnostics';

const statusLabels: Record<EmailAccountStatus['state'], string> = {
  connecting: 'Connecting',
  connected: 'Configured',
  reauthentication_required:
    'Disconnect and reconnect to replace the app password',
  unavailable: 'Unavailable',
  error: 'Last check or cleanup failed',
};

export function AccountConnection({
  account,
  available,
  cleanupPending,
  onRemoving,
  onRemoved,
}: {
  account: EmailAccount;
  available: boolean;
  cleanupPending: boolean;
  onRemoving: (removing: boolean) => void;
  onRemoved: () => void;
}) {
  const [status, setStatus] = useState(account.status);
  const [activity, setActivity] = useState<'test' | 'disconnect'>();
  const [confirm, setConfirm] = useState(false);
  const [cleanupFailed, setCleanupFailed] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const mounted = useRef(false);
  const busy = useRef(false);
  const confirmButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (confirm) confirmButton.current?.focus();
  }, [confirm]);

  useEffect(() => {
    setStatus(account.status);
  }, [account.status]);

  async function perform(action: 'test' | 'disconnect') {
    if (busy.current) return;

    const disconnecting = action === 'disconnect';
    busy.current = true;
    if (disconnecting) onRemoving(true);
    setActivity(action);
    setConfirm(false);
    setFeedback(undefined);

    try {
      if (disconnecting) {
        await emailApi.disconnect(account.id);
      } else {
        const tested = await emailApi.test(account.id);
        if (!mounted.current) return;
        setStatus(tested);
        setFeedback({ text: 'Connection test succeeded.' });
      }
    } catch (error) {
      if (!mounted.current) return;
      if (disconnecting) setCleanupFailed(true);
      setFeedback({
        text: errorText(error, 'Email operation failed. Try again.'),
        error: true,
      });
      const cached = await emailApi.status(account.id).catch(() => undefined);
      if (mounted.current && cached) setStatus(cached);
      return;
    } finally {
      busy.current = false;
      if (mounted.current) {
        if (disconnecting) onRemoving(false);
        setActivity(undefined);
      }
    }

    if (disconnecting && mounted.current) onRemoved();
  }

  const outlook = account.connectorId === OUTLOOK_CONNECTOR_ID;
  const needsCleanup = cleanupPending || cleanupFailed;
  const canTest =
    available && !needsCleanup && status.state !== 'reauthentication_required';
  const canRetrieve = canTest && status.state !== 'unavailable';

  return (
    <>
      <p>
        Last known status:{' '}
        {needsCleanup
          ? 'Cleanup failed. Retry disconnect.'
          : outlook && status.state === 'reauthentication_required'
            ? 'Access expired or was revoked. Disconnect and reconnect Outlook.'
            : statusLabels[status.state]}
        {status.lastCheckedAt
          ? ` · ${new Date(status.lastCheckedAt).toLocaleString()}`
          : ''}
      </p>
      <div className="email-actions">
        <Button
          variant="secondary"
          disabled={!canTest || !!activity || confirm}
          onClick={() => void perform('test')}
        >
          Test connection
        </Button>
        <Button
          variant="secondary"
          disabled={!available || !!activity || confirm}
          onClick={() => setConfirm(true)}
        >
          {needsCleanup ? 'Retry disconnect' : 'Disconnect account'}
        </Button>
      </div>
      {confirm && (
        <div role="group" aria-label="Confirm email disconnect">
          <p>
            {outlook
              ? 'Remove this account and its saved credentials from Kompas? This does not delete mail or revoke Microsoft consent.'
              : 'Remove this account and its saved password from Kompas? Your Gmail messages stay in Gmail. You can also revoke the app password in your Google Account.'}
          </p>
          <div className="email-actions">
            <Button
              ref={confirmButton}
              variant="secondary"
              onClick={() => setConfirm(false)}
            >
              Keep account
            </Button>
            <Button onClick={() => void perform('disconnect')}>
              Remove local account
            </Button>
          </div>
        </div>
      )}
      {activity && (
        <p role="status">
          {activity === 'test'
            ? 'Testing connection…'
            : 'Removing local account…'}
        </p>
      )}
      {feedback && (
        <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>
      )}
      {outlook && canRetrieve && (
        <p>
          Outlook text search covers up to 1,000 results before date filtering.
          If a query fails, narrow the folder or text, or simplify the filters.
          If access expired, disconnect and reconnect Outlook.
        </p>
      )}
      {canRetrieve && !confirm && activity !== 'disconnect' && (
        <EmailDiagnostics accountId={account.id} />
      )}
    </>
  );
}
