import { useCallback, useEffect, useRef, useState } from 'react';
import type { Application } from '../../../../../../shared/contracts/applications';
import type { OpportunityDetail } from '../../../../../../shared/contracts/job-discovery';
import { useKopi } from '../../../kopi/GlobalKopi';
import { knownExperience } from '../../../skills/skillTalk';
import { requirementsOf, type Requirement } from './applicationView';

/**
 * "What they're looking for", kept up to date: ticked for what your
 * profile shows and what you've told Kopi since. While it's open she asks
 * about the rest, and each answer ticks it off.
 */
export function useLookingFor({
  application,
  role,
  hidden,
}: {
  application: Application | null;
  role: OpportunityDetail | null;
  /** A menu or the role card is open over the dialog. */
  hidden: boolean;
}): Requirement[] {
  // What your CV and profile show (null until read).
  const [known, setKnown] = useState<string | null>(null);
  const roleId = role?.opportunityId ?? null;
  // The role shown now: a late read for one you've stepped past is
  // dropped rather than put on this one.
  const showing = useRef(roleId);
  showing.current = roleId;

  const refresh = useCallback(async () => {
    const text = await knownExperience();
    if (showing.current === roleId) setKnown(text);
  }, [roleId]);

  // On opening (and stepping to another application): what's known now.
  useEffect(() => {
    setKnown(null);
    void refresh();
  }, [refresh]);

  const asks = requirementsOf(role, known);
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
          hidden,
          onLearned: () => void refresh(),
        }
      : null,
  );

  return asks;
}
