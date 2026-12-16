import {
  createSavedSearch,
  executeDiscoveryWorkflow,
  listDiscoveryRuns,
  listSavedSearches,
  startDiscoveryRun,
  updateSavedSearch,
} from '../../api';
import {
  jobDiscoveryConfigurationV1Schema,
  newJobDiscoveryConfiguration,
  type JobDiscoveryConfigurationV1,
} from '../../../shared/contracts/job-discovery';

/** A saved search can aim at up to five roles. */
const MAX_ROLES = 5;

export type SearchAim = {
  roles?: string[];
  level?: string | null;
  location?: string | null;
};

/**
 * A search saved by an older version can carry limits this version no
 * longer allows, which makes any update fail. Keep what it's looking for
 * and take today's defaults for the rest.
 */
function upToDate(
  config: JobDiscoveryConfigurationV1,
): JobDiscoveryConfigurationV1 {
  if (jobDiscoveryConfigurationV1Schema.safeParse(config).success)
    return config;

  const fresh = newJobDiscoveryConfiguration();
  return {
    ...fresh,
    name: config.name?.trim() || fresh.name,
    active: config.active,
    intent: { ...fresh.intent, ...config.intent },
  };
}

function distinctRoles(roles: string[]): string[] {
  const seen = new Set<string>();
  return roles
    .map((role) => role.trim().slice(0, 200))
    .filter((role) => {
      const key = role.toLowerCase();
      if (!role || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_ROLES);
}

/**
 * Points the active saved search at a role (adding it to the roles it
 * already looks for), level and place, or makes one if there's none.
 */
export async function aimSearch(aim: SearchAim): Promise<string | null> {
  const newRoles = distinctRoles(aim.roles ?? []);
  const page = await listSavedSearches({ limit: 50 });
  const active = page.items.find((item) => item.config.active);

  if (active) {
    const config = upToDate(active.config);
    const intent = config.intent;
    const roles = distinctRoles([...newRoles, ...intent.targetRoles]);

    const saved = await updateSavedSearch(active.id, {
      ...config,
      intent: {
        ...intent,
        targetRoles: roles.length ? roles : intent.targetRoles,
        seniority: aim.level ?? intent.seniority,
        location: aim.location ?? intent.location,
      },
    });
    return saved.id;
  }

  if (!newRoles.length) return null;

  const config = newJobDiscoveryConfiguration();
  const saved = await createSavedSearch({
    ...config,
    name: newRoles[0],
    intent: {
      ...config.intent,
      targetRoles: newRoles,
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
