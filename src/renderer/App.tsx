import React, { useEffect, useState } from 'react';
import { getOnboardingStatus } from './api';
import { Button } from './presentation/components/Button';
import { Onboarding } from './pages/onboarding/Onboarding';
import { ErrorBoundary } from './app/ErrorBoundary';
import { Notifications } from './app/Notifications';
import { Shell } from './presentation/Shell';
import { TasteShell } from './presentation/taste/TasteShell';
import {
  onThemeChange,
  readTheme,
  type ThemeName,
} from './presentation/taste/theme';

export function App() {
  const [status, setStatus] = useState<
    'loading' | 'error' | 'incomplete' | 'complete'
  >('loading');
  async function load() {
    setStatus('loading');
    try {
      setStatus(
        (await getOnboardingStatus()).completed ? 'complete' : 'incomplete',
      );
    } catch {
      setStatus('error');
    }
  }
  useEffect(() => {
    void load();
  }, []);

  const [theme, setTheme] = useState<ThemeName>(readTheme);
  useEffect(() => onThemeChange(setTheme), []);

  // Taste runs its own onboarding; the classic look keeps this one.
  const inTaste = theme === 'taste';
  const statusKnown = status === 'incomplete' || status === 'complete';

  return (
    <ErrorBoundary>
      <Notifications>
        {status === 'loading' && <div role="status">Loading workspace…</div>}
        {status === 'error' && (
          <div role="alert">
            Unable to read onboarding status.{' '}
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        )}
        {inTaste && statusKnown && (
          <TasteShell
            setupDone={status === 'complete'}
            onSetupDone={() => setStatus('complete')}
          />
        )}
        {!inTaste && status === 'incomplete' && (
          <Onboarding onComplete={() => setStatus('complete')} />
        )}
        {!inTaste && status === 'complete' && <Shell />}
      </Notifications>
    </ErrorBoundary>
  );
}
