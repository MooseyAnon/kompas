import React from 'react';
import { InterviewsPage } from '../../../../pages/interviews/InterviewsPage';
import { saveTheme } from '../../theme';
import './TasteInterviews.css';

/**
 * Interview practice in Taste: the interviews page (prepare, history and
 * competencies) on a frosted panel over the sky, until Taste has its own
 * interview screens.
 */
export function TasteInterviews() {
  return (
    <section className="taste-interviews" aria-label="Interviews">
      <div className="taste-interviews-panel">
        <InterviewsPage
          onNavigate={(destination) => {
            // Local AI lives in Settings, which Taste doesn't have yet:
            // until it does, that's in the classic look.
            if (destination === 'settings') saveTheme('meadow');
          }}
        />
      </div>
    </section>
  );
}
