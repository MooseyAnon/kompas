import React, { useEffect, useState } from 'react';
import { getOnboardingStatus } from './api';
import { Button } from './presentation/components/Button';
import { Onboarding } from './pages/onboarding/Onboarding';
import { ErrorBoundary } from './app/ErrorBoundary';
import { Notifications } from './app/Notifications';
import { Shell } from './presentation/Shell';
import { TasteShell } from './presentation/taste/TasteShell';
import { TasteOnboarding } from './presentation/taste/onboarding/TasteOnboarding';
import {
  onReplayOnboarding,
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
  const [replay, setReplay] = useState(false);
  useEffect(() => onReplayOnboarding(() => setReplay(true)), []);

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
        {status === 'incomplete' &&
          (theme === 'taste' ? (
            <TasteOnboarding onComplete={() => setStatus('complete')} />
          ) : (
            <Onboarding onComplete={() => setStatus('complete')} />
          ))}
        {status === 'complete' &&
          (theme === 'taste' ? (
            replay ? (
              <TasteOnboarding replay onComplete={() => setReplay(false)} />
            ) : (
              <TasteShell />
            )
          ) : (
            <Shell />
          ))}
      </Notifications>
    </ErrorBoundary>
  );
}
