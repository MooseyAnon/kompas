import React, { useEffect, useRef, useState } from 'react';
import { Button } from '../../../presentation/components/Button';
import { errorText } from '../shared';
import { emailApi } from './email-api';

export function OutlookSetup({ onConnected }: { onConnected: () => void }) {
  const active = useRef<{ id: string; cancelled: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [cancelling, setCancelling] = useState(false);

  useEffect(
    () => () => {
      const operation = active.current;
      active.current = null;
      if (operation) void emailApi.cancelConnect(operation.id).catch(() => {});
    },
    [],
  );

  async function connect() {
    if (active.current) return;
    const operation = { id: crypto.randomUUID(), cancelled: false };
    active.current = operation;
    setPending(true);
    setFeedback(undefined);
    try {
      await emailApi.connectOutlook(operation.id);
      if (active.current !== operation || operation.cancelled) return;
      setFeedback({
        text: 'Outlook connected. Select the account below to test it.',
      });
      onConnected();
    } catch (error) {
      if (active.current !== operation || operation.cancelled) return;
      setFeedback({
        error: true,
        text:
          errorText(error, 'Outlook sign-in failed.') +
          ' Check your network and key store, then retry. If consent was denied, allow read access or ask your administrator for approval.',
      });
    } finally {
      if (active.current === operation) {
        if (operation.cancelled)
          setFeedback({
            text: 'Sign-in stopped. Close the browser tab and refresh email settings to check accounts.',
          });
        active.current = null;
        setCancelling(false);
        setPending(false);
      }
    }
  }

  async function cancel() {
    const operation = active.current;
    if (!operation || operation.cancelled) return;
    operation.cancelled = true;
    setCancelling(true);
    try {
      await emailApi.cancelConnect(operation.id);
    } catch {
      if (active.current !== operation) return;
      operation.cancelled = false;
      setCancelling(false);
      setFeedback({
        error: true,
        text: 'Cancellation could not be confirmed. Close the tab and refresh email settings.',
      });
    }
  }

  return (
    <>
      <Button
        disabled={cancelling}
        onClick={() => (pending ? void cancel() : void connect())}
      >
        {cancelling
          ? 'Cancelling…'
          : pending
            ? 'Cancel Outlook sign-in'
            : 'Connect Outlook'}
      </Button>
      {pending && (
        <p role="status">
          Sign in to Microsoft in your browser and approve read access, then
          return to Kompas within two minutes.
        </p>
      )}
      {feedback && (
        <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>
      )}
    </>
  );
}
