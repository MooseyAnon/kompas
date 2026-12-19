import React, { useEffect, useRef, useState } from 'react';
import { gmailSetupSchema } from '../../../../shared/contracts/email-settings';
import { Button } from '../../../presentation/components/Button';
import { errorText } from '../shared';
import { emailApi } from './email-api';

export function GmailSetup({ onConnected }: { onConnected: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [failed, setFailed] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = useRef<string | null>(null);

  useEffect(
    () => () => {
      const operationId = current.current;
      current.current = null;
      if (operationId) void emailApi.cancelConnect(operationId).catch(() => {});
    },
    [],
  );

  useEffect(() => {
    if (expanded) address.current?.focus();
    else if (feedback) trigger.current?.focus();
  }, [expanded, feedback]);

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    if (current.current || !address.current || !password.current) return;

    const setup = gmailSetupSchema.safeParse({
      emailAddress: address.current.value,
      appPassword: password.current.value,
    });
    password.current.value = '';
    if (!setup.success) {
      setFailed(true);
      setFeedback(
        'Enter a valid Gmail address and a 16-letter Google app password.',
      );
      password.current.focus();
      return;
    }

    const id = globalThis.crypto.randomUUID();
    current.current = id;
    setPending(true);
    setFeedback('');
    try {
      await emailApi.connect(setup.data, id);
      if (current.current !== id) return;
      setFailed(false);
      setFeedback('Gmail account connected. Select it below to test it.');
      setExpanded(false);
      onConnected();
    } catch (error) {
      if (current.current !== id) return;
      setFailed(true);
      setFeedback(
        errorText(
          error,
          'Gmail setup failed. Enter a new app password to retry.',
        ),
      );
    } finally {
      if (current.current === id) {
        current.current = null;
        setPending(false);
        setCancelling(false);
      }
    }
  }

  function cancel() {
    if (password.current) password.current.value = '';
    const id = current.current;
    if (!id) {
      setExpanded(false);
      setFeedback('Gmail setup cancelled.');
      setFailed(false);
      return;
    }

    setCancelling(true);
    void emailApi.cancelConnect(id).catch(() => {
      if (current.current !== id) return;
      setCancelling(false);
      setFailed(true);
      setFeedback(
        'Cancellation could not be sent. Wait for setup to finish or try again.',
      );
    });
  }

  return (
    <>
      {!expanded ? (
        <Button
          ref={trigger}
          onClick={() => {
            setFeedback('');
            setExpanded(true);
          }}
        >
          Connect Gmail
        </Button>
      ) : (
        <form
          className="email-grid"
          onSubmit={(event) => void connect(event)}
          autoComplete="off"
          noValidate
        >
          <label>
            Gmail address
            <input
              ref={address}
              type="email"
              maxLength={254}
              disabled={pending}
              autoComplete="off"
            />
          </label>
          <label>
            Google app password
            <input
              ref={password}
              type="password"
              maxLength={64}
              disabled={pending}
              autoComplete="off"
            />
          </label>
          <div className="email-actions">
            <Button type="submit" disabled={pending}>
              {pending ? 'Connecting…' : 'Connect account'}
            </Button>
            <Button variant="secondary" disabled={cancelling} onClick={cancel}>
              {cancelling ? 'Cancelling…' : 'Cancel setup'}
            </Button>
          </div>
        </form>
      )}
      {feedback && <p role={failed ? 'alert' : 'status'}>{feedback}</p>}
    </>
  );
}
