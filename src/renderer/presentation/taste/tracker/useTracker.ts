import { useCallback, useEffect, useState } from 'react';
import type { TailoredCv } from '../../../../shared/contracts';
import type { Application } from '../../../../shared/contracts/applications';
import {
  applyReviewOpportunity,
  decideReviewOpportunity,
  getApplication,
  getReviewOpportunity,
  previewReviewApply,
  recordApplicationStage,
  updateApplication,
} from '../../../api';
import { STAGE_FOR, type TrackerStatus } from './status';

/** What the folder knows about the role behind one tailored CV. */
export type TrackedRole = {
  application: Application | null;
  /** The job posting, for "Apply ↗". */
  postingUrl: string | null;
};

async function loadRole(opportunityId: string): Promise<TrackedRole> {
  const role = await getReviewOpportunity(opportunityId);
  const postingUrl =
    role.canonicalUrl ?? role.latestSource?.discoveredUrl ?? null;
  if (!role.applicationId) return { application: null, postingUrl };

  const { application } = await getApplication(role.applicationId);
  return {
    application: application.archivedAt ? null : application,
    postingUrl,
  };
}

/**
 * The application for a role, making one the first time its status moves
 * past Ready to apply. Saying you've applied is taken as confirming the
 * posting is real, so an unverified link doesn't block it.
 */
async function applicationFor(opportunityId: string): Promise<string> {
  const preview = await previewReviewApply(opportunityId);
  const existing = preview.applicationId ?? preview.manualMatchId;
  if (existing) return existing;

  if (preview.dismissed) await decideReviewOpportunity(opportunityId, 'saved');

  return applyReviewOpportunity(opportunityId, {
    confirmUnverified: true,
    withoutSnapshot: preview.snapshot !== 'available',
    allowDuplicate: false,
  });
}

/**
 * Records a new status on an application and returns it fresh. Back to
 * Ready also clears the applied date, so it no longer counts as sent.
 */
export async function moveApplication(
  applicationId: string,
  status: TrackerStatus,
): Promise<Application> {
  await recordApplicationStage({ applicationId, ...STAGE_FOR[status] });

  if (status === 'ready')
    await updateApplication({ id: applicationId, patch: { appliedAt: null } });

  return (await getApplication(applicationId)).application;
}

/**
 * Each tailored CV's application and status, keyed by role. `setStatus`
 * records the new stage (creating the application if needed) and
 * returns once the change is saved.
 */
export function useTracker(items: TailoredCv[]) {
  const [roles, setRoles] = useState<Record<string, TrackedRole>>({});
  const [loaded, setLoaded] = useState(false);

  // Only reload when the set of roles changes, not on every writing poll.
  const key = [...new Set(items.map((item) => item.opportunityId))]
    .sort()
    .join(',');

  useEffect(() => {
    let live = true;
    const ids = key ? key.split(',') : [];

    void Promise.all(
      ids.map(async (id) => {
        try {
          return [id, await loadRole(id)] as const;
        } catch {
          return null;
        }
      }),
    ).then((found) => {
      if (!live) return;
      setRoles(Object.fromEntries(found.filter((entry) => entry !== null)));
      setLoaded(true);
    });

    return () => {
      live = false;
    };
  }, [key]);

  const setStatus = useCallback(
    async (opportunityId: string, status: TrackerStatus) => {
      const known = roles[opportunityId] ?? null;
      const current = known?.application ?? null;
      if (!current && status === 'ready') return;

      const applicationId =
        current?.id ?? (await applicationFor(opportunityId));
      const application = await moveApplication(applicationId, status);
      setRoles((all) => ({
        ...all,
        [opportunityId]: {
          postingUrl: known?.postingUrl ?? null,
          application,
        },
      }));
    },
    [roles],
  );

  return { roles, loaded, setStatus };
}
