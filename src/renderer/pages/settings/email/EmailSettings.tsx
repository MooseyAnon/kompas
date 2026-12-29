import React, { useEffect, useRef, useState } from 'react';
import type { EmailAccount } from '../../../../shared/contracts/email';
import {
  GMAIL_CONNECTOR_ID,
  OUTLOOK_CONNECTOR_ID,
  type EmailSettingsInfo,
} from '../../../../shared/contracts/email-settings';
import { Button } from '../../../presentation/components/Button';
import { Card } from '../../../presentation/components/Card';
import { errorText } from '../shared';
import { emailApi } from './email-api';
import { AccountConnection } from './AccountConnection';
import { GmailSetup } from './GmailSetup';
import { OutlookSetup } from './OutlookSetup';
import './EmailSettings.css';

export function EmailSettings() {
  const [accounts, setAccounts] = useState<EmailAccount[]>([]);
  const [info, setInfo] = useState<EmailSettingsInfo>();
  const [selectedId, setSelectedId] = useState('');
  const [pending, setPending] = useState(true);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [removing, setRemoving] = useState(false);
  const generation = useRef(0);

  async function refresh(
    loadInfo: () => Promise<EmailSettingsInfo> = emailApi.info,
  ): Promise<void> {
    const id = ++generation.current;
    setPending(true);
    setProblem('');

    // Unlock can reconcile registrations, so read the account list afterward.
    const [providerResult] = await Promise.allSettled([loadInfo()]);
    if (id !== generation.current) return;

    const [accountsResult] = await Promise.allSettled([emailApi.accounts()]);
    if (id !== generation.current) return;

    const configured =
      accountsResult.status === 'fulfilled' ? accountsResult.value : [];
    if (providerResult.status === 'fulfilled') setInfo(providerResult.value);
    setAccounts(configured);
    setSelectedId((selected) =>
      configured.some((account) => account.id === selected) ? selected : '',
    );

    const failure = [providerResult, accountsResult].find(
      (result) => result.status === 'rejected',
    );
    if (failure) {
      setProblem(
        errorText(
          failure.reason,
          'Email settings could not load. Try refreshing.',
        ),
      );
    }
    setPending(false);
  }

  useEffect(() => {
    void refresh();
    return () => {
      ++generation.current;
    };
  }, []);

  const selected = accounts.find((account) => account.id === selectedId);
  const storageReady = info?.storage === 'os' || info?.storage === 'local-key';

  return (
    <section className="email-settings" aria-labelledby="email-title">
      <h2 id="email-title">Email integrations</h2>
      {info && !storageReady && (
        <Card variant="subtle" padding="regular" className="email-card">
          <p>
            Kompas uses your system’s secure storage to protect saved Outlook
            sign-in tokens and Gmail app passwords. On Mac, you may be asked to
            allow Keychain access.
          </p>
          <Button
            disabled={pending}
            onClick={(): void => void refresh(emailApi.unlock)}
          >
            {info.storage === 'unavailable'
              ? 'Retry unlock'
              : 'Unlock email storage'}
          </Button>
          {info.storage === 'unavailable' && (
            <p role="alert">
              Email storage is unavailable. Unlock your system key store or
              restore access to the original Kompas data and key, then retry.
              Existing records were kept.
            </p>
          )}
        </Card>
      )}
      <Card variant="subtle" padding="regular" className="email-card">
        <h3>Gmail</h3>
        <p>
          Kompas reads email locally when you ask. It does not send or change
          messages. A Google app password itself is not limited to read-only
          access.
        </p>
        <p>
          Enable Google 2-Step Verification, then{' '}
          <a
            href="https://myaccount.google.com/apppasswords"
            target="_blank"
            rel="noopener noreferrer"
          >
            create a Google app password
          </a>
          . Some Google accounts do not support app passwords. Do not enter your
          regular Google password.
        </p>
        {info?.storage === 'local-choice' && (
          <>
            <p>
              System-backed key protection is unavailable. A local key is less
              secure: anyone who copies the full Kompas data directory can
              decrypt the saved credentials. Choose this only if you accept that
              risk, or leave email unconnected.
            </p>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={(): void => void refresh(emailApi.acceptLocalKey)}
            >
              Accept and use a local key
            </Button>
          </>
        )}
        {storageReady && (
          <>
            <p>
              {info.storage === 'os'
                ? 'Available · System-protected key'
                : 'Available · Local key'}
            </p>
            <GmailSetup onConnected={() => void refresh()} />
          </>
        )}
      </Card>
      <Card variant="subtle" padding="regular" className="email-card">
        <h3>Outlook</h3>
        <p>
          Sign in through your system browser to grant read-only Microsoft mail
          access. Kompas encrypts your credentials locally. Your organisation
          may require administrator approval or block unverified publishers.
        </p>
        {storageReady &&
          (info.outlookAvailable ? (
            <OutlookSetup onConnected={() => void refresh()} />
          ) : (
            <p role="alert">
              Outlook setup is unavailable. Check credential storage and restart
              Kompas with a configured Microsoft application.
            </p>
          ))}
      </Card>
      <Card variant="subtle" padding="regular" className="email-card">
        <h3>Configured accounts</h3>
        <p>
          Cached status is not an active connection. Kompas does not check mail
          in the background.
        </p>
        <Button
          variant="secondary"
          disabled={pending || removing}
          onClick={() => {
            setNotice('');
            void refresh();
          }}
        >
          Refresh email settings
        </Button>
        {pending && <p role="status">Loading email settings…</p>}
        {problem && <p role="alert">{problem}</p>}
        {notice && <p role="status">{notice}</p>}
        {!pending && !problem && accounts.length === 0 && (
          <p>No email accounts configured.</p>
        )}
        {accounts.length > 0 && (
          <label>
            Test account
            <select
              value={selectedId}
              disabled={removing}
              onChange={(event) => {
                setNotice('');
                setSelectedId(event.target.value);
              }}
            >
              <option value="">Choose an account</option>
              {accounts.map((account) => (
                <option
                  key={account.id}
                  value={account.id}
                  disabled={
                    account.connectorId !== GMAIL_CONNECTOR_ID &&
                    account.connectorId !== OUTLOOK_CONNECTOR_ID
                  }
                >
                  {account.emailAddress} ·{' '}
                  {account.connectorId === GMAIL_CONNECTOR_ID
                    ? 'Gmail'
                    : account.connectorId === OUTLOOK_CONNECTOR_ID
                      ? 'Outlook'
                      : 'Connector unavailable'}
                </option>
              ))}
            </select>
          </label>
        )}
        {selected && (
          <AccountConnection
            key={selected.id}
            account={selected}
            available={
              storageReady &&
              (selected.connectorId === GMAIL_CONNECTOR_ID ||
                info.outlookAvailable)
            }
            cleanupPending={
              info?.cleanupPendingAccountIds.includes(selected.id) ?? false
            }
            onRemoving={setRemoving}
            onRemoved={() => {
              setSelectedId('');
              setNotice(
                selected.connectorId === OUTLOOK_CONNECTOR_ID
                  ? 'Account disconnected from Kompas. Microsoft consent is still in place.'
                  : 'Account disconnected from Kompas. You can revoke its app password in Google Account settings.',
              );
              void refresh();
            }}
          />
        )}
      </Card>
    </section>
  );
}
