import { useCallback, useEffect, useRef, useState } from 'react';
import type { TailoredCv } from '../../../../shared/contracts';
import type { Application } from '../../../../shared/contracts/applications';
import type { OpportunityDetail } from '../../../../shared/contracts/job-discovery';
import { refreshOpportunityMatch } from '../../../api';
import { useKopi } from '../kopi/GlobalKopi';
import { knownExperience } from '../skills/skillTalk';
import { requirementsOf, type Requirement } from './applicationView';

/**
 * "What they're looking for", kept up to date: ticked for what the CV
 * shows and what you've told Kopi since. While it's open she asks about
 * the rest, and each answer re-scores the role's match.
 */
export function useLookingFor({
  application,
  role,
  cv,
  hidden,
  onRole,
}: {
  application: Application | null;
  role: OpportunityDetail | null;
  cv: TailoredCv | null;
  /** A menu or the role card is open over the dialog. */
  hidden: boolean;
  /** The role, re-scored against what you've said. */
  onRole: (role: OpportunityDetail) => void;
}): Requirement[] {
  // What your CV and profile show (null until read).
  const [known, setKnown] = useState<string | null>(null);
  const roleId = role?.opportunityId ?? null;
  const rescored = useRef(onRole);
  rescored.current = onRole;
  // The role shown now: a late answer for one you've stepped past is
  // dropped rather than put on this one.
  const showing = useRef(roleId);
  showing.current = roleId;

  const refresh = useCallback(async () => {
    const [text, fresh] = await Promise.all([
      knownExperience(),
      roleId ? refreshOpportunityMatch(roleId).catch(() => null) : null,
    ]);
    if (showing.current !== roleId) return;

    setKnown(text);
    if (fresh) rescored.current(fresh);
  }, [roleId]);

  // On opening (and stepping to another application): what's known now,
  // and the match as it stands with it.
  useEffect(() => {
    setKnown(null);
    void refresh();
  }, [refresh]);

  const asks = requirementsOf(role, cv, known);
  const unticked =
    known === null
      ? []
      : asks.filter((ask) => !ask.shown).map((ask) => ask.text);

  useKopi(
    'application',
    application
      ? {
          page: 'profile',
          priority: 1,
          topic: `application:${application.id}`,
          skills: unticked,
          roleTitle: application.roleTitle,
          cvFor: application.companyName,
          hidden,
          onLearned: () => void refresh(),
        }
      : null,
  );

  return asks;
}
