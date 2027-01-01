import { Minus, Square, X } from 'lucide-react';
import React, { useState } from 'react';
import { AudioSettings } from '../../../../pages/settings/audio/AudioSettings';
import { BrowserSettings } from '../../../../pages/settings/browsers/BrowserSettings';
import { DiagnosticsSettings } from '../../../../pages/settings/diagnostics/DiagnosticsSettings';
import { EmailSettings } from '../../../../pages/settings/email/EmailSettings';
import { LocalAi } from '../../../../pages/settings/local-ai/LocalAi';
import { StorageSettings } from '../../../../pages/settings/storage/StorageSettings';
import { SystemSettings } from '../../../../pages/settings/system/SystemSettings';
import { HoodPicker } from '../../companion/HoodPicker';
import { HOODS, readHood, saveHood, type HoodId } from '../../companion/hoods';
import { replayOnboarding, saveTheme } from '../../theme';
import '../profile/FilesWindow.css';
import './SettingsWindow.css';
import { StageOverlay } from '../../Stage';

type Section =
  | 'character'
  | 'local-ai'
  | 'audio'
  | 'browsers'
  | 'system'
  | 'diagnostics'
  | 'storage'
  | 'email';

const SECTIONS: { id: Section; name: string; icon: string }[] = [
  { id: 'character', name: 'Character', icon: '🍅' },
  { id: 'local-ai', name: 'Local AI', icon: '🤖' },
  { id: 'audio', name: 'Audio', icon: '🎙️' },
  { id: 'browsers', name: 'Browsers', icon: '🌐' },
  { id: 'system', name: 'System', icon: '🖥️' },
  { id: 'diagnostics', name: 'Diagnostics', icon: '🩺' },
  { id: 'storage', name: 'Data & Storage', icon: '🗄️' },
  { id: 'email', name: 'Email', icon: '✉️' },
];

/** Kopi's look: picked at the end of setup, and changed here. */
function CharacterSettings() {
  const [hood, setHood] = useState<HoodId>(readHood);
  const pick = (next: HoodId) => {
    saveHood(next);
    setHood(next);
  };
  const name = HOODS.find((item) => item.id === hood)?.name ?? hood;

  return (
    <div className="taste-settings-character">
      <p>
        Slide to try each look on. Kompas wears the one you pick everywhere she
        shows up.
      </p>
      <HoodPicker value={hood} onChange={pick} />
      <p className="taste-settings-saved" role="status">
        ✓ {name} it is
      </p>
    </div>
  );
}

/** Taste's own extras on the System page: replay, and the classic look. */
function TasteSystemExtras() {
  return (
    <div className="taste-settings-extras">
      <div>
        <h3>Onboarding</h3>
        <p>Go through it again. Your answers update your profile and search.</p>
      </div>
      <button type="button" onClick={replayOnboarding}>
        Replay onboarding
      </button>

      <div>
        <h3>Classic look</h3>
        <p>Switch back any time from the classic System page.</p>
      </div>
      <button type="button" onClick={() => saveTheme('meadow')}>
        Use the classic look
      </button>
    </div>
  );
}

/** One section's page, as the classic settings show it. */
function SectionPage({
  section,
  onOpen,
}: {
  section: Section;
  onOpen: (section: Section) => void;
}) {
  switch (section) {
    case 'character':
      return <CharacterSettings />;
    case 'local-ai':
      return <LocalAi />;
    case 'audio':
      return <AudioSettings />;
    case 'browsers':
      return <BrowserSettings />;
    case 'system':
      return (
        <>
          <TasteSystemExtras />
          <SystemSettings
            showLookSwitch={false}
            onOpenLocalAi={() => onOpen('local-ai')}
          />
        </>
      );
    case 'diagnostics':
      return <DiagnosticsSettings />;
    case 'storage':
      return <StorageSettings />;
    case 'email':
      return <EmailSettings />;
  }
}

/**
 * Settings, as an XP-era Control Panel window like "Your files". The
 * pages are the app's existing settings, restyled in Taste's colours and
 * type inside this window.
 */
export function SettingsWindow({
  start = 'local-ai',
  onClose,
}: {
  /** The section it opens on. */
  start?: Section;
  onClose: () => void;
}) {
  const [section, setSection] = useState<Section>(start);
  const [big, setBig] = useState(false);
  const current = SECTIONS.find((item) => item.id === section)!;

  return (
    <StageOverlay>
      <div className="taste-files-backdrop" onClick={onClose}>
        <section
          className="taste-xp taste-settings-window"
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
          data-big={big || undefined}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="taste-xp-title">
            <span aria-hidden="true">⚙️</span>
            <h2>Control Panel</h2>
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

          <div className="taste-xp-address">
            <span>Address</span>
            <p>{`C:\\Kompas\\Control Panel\\${current.name}`}</p>
          </div>

          <div className="taste-xp-body">
            <nav className="taste-xp-tree" aria-label="Settings">
              <p>Settings</p>
              <ul>
                {SECTIONS.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={section === item.id || undefined}
                      onClick={() => setSection(item.id)}
                    >
                      <span aria-hidden="true">{item.icon}</span>
                      {item.name}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="taste-settings">
              <h3 className="taste-settings-heading">
                <span aria-hidden="true">{current.icon}</span> {current.name}
              </h3>
              <SectionPage section={section} onOpen={setSection} />
            </div>
          </div>
        </section>
      </div>
    </StageOverlay>
  );
}
