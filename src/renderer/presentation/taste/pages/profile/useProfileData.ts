import { useCallback, useEffect, useState } from 'react';
import {
  getProfile,
  listApplications,
  listConfirmedSkills,
  listDocuments,
  listTargets,
} from '../../../../api';
import type { Application } from '../../../../../shared/contracts/applications';
import type { Profile, Target } from '../../../../../shared/contracts/identity';
import { newestFirst, sentApplications } from './profileStats';

/** Enough pages for a year of busy job hunting; the log only shows recent. */
const MAX_PAGES = 10;

export type ProfileData = {
  profile: Profile;
  targets: Target[];
  applications: Application[];
  skills: string[];
  fileCount: number;
};

async function allApplications(): Promise<Application[]> {
  const items: Application[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await listApplications({ limit: 50, cursor });
    items.push(...result.items);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }

  return newestFirst(items);
}

/** Everything Profile shows, read fresh. */
export async function loadProfileData(): Promise<ProfileData> {
  const [profile, targets, applications, skills, documents] = await Promise.all(
    [
      getProfile(),
      listTargets(),
      allApplications(),
      listConfirmedSkills(),
      listDocuments(),
    ],
  );

  return {
    profile,
    targets: targets.filter((target) => target.active),
    applications: sentApplications(applications),
    skills,
    fileCount: documents.length,
  };
}

export function useProfileData() {
  const [data, setData] = useState<ProfileData | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setData(await loadProfileData());
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, failed, reload: load };
}
