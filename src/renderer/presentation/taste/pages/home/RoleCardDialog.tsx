import { X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { OpportunityDetail } from '../../../../../shared/contracts/job-discovery';
import { getReviewOpportunity } from '../../../../api';
import { RoleCardView } from './RoleCardView';
import { companyName, roleCardOf } from './roleCard';
import './RoleCardDialog.css';
import { StageOverlay } from '../../Stage';

/**
 * A role's card as it was in the deck, as a dialog: opened from the CV
 * folder ("See role") to remind you what the CV was written for.
 */
export function RoleCardDialog({
  opportunityId,
  onClose,
}: {
  opportunityId: string;
  onClose: () => void;
}) {
  const [role, setRole] = useState<OpportunityDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let current = true;
    getReviewOpportunity(opportunityId).then(
      (loaded) => current && setRole(loaded),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [opportunityId]);

  useEffect(() => {
    close.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Only this dialog closes, not the folder under it.
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <StageOverlay>
      <div
        className="taste-role-dialog-backdrop"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
      >
        <section
          className="taste-role-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={role ? `${role.title} role card` : 'Role card'}
          onClick={(event) => event.stopPropagation()}
        >
          <header>
            {role && (
              <div>
                {companyName(role.company) && (
                  <p>{companyName(role.company)}</p>
                )}
                <h2>{role.title}</h2>
              </div>
            )}
            <button
              type="button"
              ref={close}
              aria-label="Close the role card"
              onClick={onClose}
            >
              <X aria-hidden="true" />
            </button>
          </header>
          <div className="taste-role-dialog-card">
            {role ? (
              <RoleCardView card={roleCardOf(role)} />
            ) : (
              <p className="taste-role-dialog-status" role="status">
                {failed
                  ? 'This role couldn’t be opened 😭'
                  : 'Opening the role…'}
              </p>
            )}
          </div>
        </section>
      </div>
    </StageOverlay>
  );
}
