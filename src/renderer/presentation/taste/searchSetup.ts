import {
  createSavedSearch,
  executeDiscoveryWorkflow,
  listDiscoveryRuns,
  listSavedSearches,
  startDiscoveryRun,
  updateSavedSearch,
} from '../../api';
import { newJobDiscoveryConfiguration } from '../../../shared/contracts/job-discovery';

/** A saved search can aim at up to five roles. */
const MAX_ROLES = 5;

export type SearchAim = {
  role?: string | null;
  level?: string | null;
  location?: string | null;
};

/**
 * Points the active saved search at a role (adding it to the roles it
 * already looks for), level and place, or makes one if there's none.
 */
export async function aimSearch(aim: SearchAim): Promise<string | null> {
  const role = aim.role?.trim();
  const page = await listSavedSearches({ limit: 50 });
  const active = page.items.find((item) => item.config.active);

  if (active) {
    const intent = active.config.intent;
    const roles = role
      ? [
          role,
          ...intent.targetRoles.filter(
            (item) => item.toLowerCase() !== role.toLowerCase(),
          ),
        ].slice(0, MAX_ROLES)
      : intent.targetRoles;

    const saved = await updateSavedSearch(active.id, {
      ...active.config,
      intent: {
        ...intent,
        targetRoles: roles,
        seniority: aim.level ?? intent.seniority,
        location: aim.location ?? intent.location,
      },
    });
    return saved.id;
  }

  if (!role) return null;

  const config = newJobDiscoveryConfiguration();
  const saved = await createSavedSearch({
    ...config,
    name: role,
    intent: {
      ...config.intent,
      targetRoles: [role],
      seniority: aim.level ?? null,
      location: aim.location ?? null,
    },
  });
  return saved.id;
}

/** Starts a search for new roles, unless one is already running. */
export async function startSearch(searchId: string): Promise<void> {
  const runs = await listDiscoveryRuns({ limit: 5 });
  if (runs.items.some((run) => run.status === 'running')) return;

  const run = await startDiscoveryRun(searchId);
  await executeDiscoveryWorkflow(run.id);
}
