import { companyName } from './roleCard';
import React, { useEffect, useRef } from 'react';
import { useCompanyBrief } from './useCompanyBrief';
import type { OpportunityDetail } from '../../../../shared/contracts/job-discovery';
import { StageOverlay } from '../Stage';

/** The whole posting, over the deck, for when the card isn't enough. */
export function FullRole({
  role,
  onClose,
}: {
  role: OpportunityDetail;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const company = companyName(role.company);
  const companyBrief = useCompanyBrief(company);

  useEffect(() => {
    close.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <StageOverlay>
      <div className="taste-full-role-backdrop" onClick={onClose}>
        <div
          className="taste-full-role"
          role="dialog"
          aria-modal="true"
          aria-label={`${role.title} full listing`}
          onClick={(event) => event.stopPropagation()}
        >
          <header>
            <div>
              <h2>{role.title}</h2>
              {company && <p>{company}</p>}
            </div>
            <button type="button" ref={close} onClick={onClose}>
              Close
            </button>
          </header>
          {companyBrief && (
            <p className="taste-full-role-company">
              <strong>About {company}</strong> {companyBrief}
            </p>
          )}
          <div className="taste-full-role-text">
            {role.postingText ?? 'The full listing isn’t available.'}
          </div>
        </div>
      </div>
    </StageOverlay>
  );
}
