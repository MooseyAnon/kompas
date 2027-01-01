import React, { useState } from 'react';
import { InterviewsPage } from '../../../../pages/interviews/InterviewsPage';
import { SettingsWindow } from '../settings/SettingsWindow';
import { Stage } from '../../Stage';
import './TasteInterviews.css';

/**
 * Interview practice in Taste: the interviews page (prepare, history and
 * competencies) on a frosted panel over the sky, until Taste has its own
 * interview screens.
 */
export function TasteInterviews() {
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <section className="taste-interviews" aria-label="Interviews">
      <div className="taste-interviews-panel">
        <InterviewsPage
          onNavigate={(destination) => {
            if (destination === 'settings') setSettingsOpen(true);
          }}
        />
      </div>

      {/* An empty stage, so Settings is drawn at stage scale like it is
          from Profile. */}
      {settingsOpen && (
        <div className="taste-interviews-settings">
          <Stage label="Settings">
            <SettingsWindow
              start="local-ai"
              onClose={() => setSettingsOpen(false)}
            />
          </Stage>
        </div>
      )}
    </section>
  );
}
