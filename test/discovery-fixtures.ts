import type { DiscoveryRunsRepository } from '../src/main/modules/job-discovery/runs.repository';
import type { DiscoveryIdentityService } from '../src/main/modules/job-discovery/identity.service';

/** Set up an admitted candidate for downstream pipeline and review tests. */
export function observeAndAdmit(
  repository: DiscoveryRunsRepository,
  ...args: Parameters<DiscoveryRunsRepository['observe']>
) {
  const identity = repository.observe(...args);

  return identity
    ? repository.admit(args[0], identity.sourceId, args[2])
    : null;
}

export function observeIdentityAndAdmit(
  repository: DiscoveryRunsRepository,
  service: DiscoveryIdentityService,
  ...args: Parameters<DiscoveryIdentityService['observe']>
) {
  const identity = service.observe(...args);

  return identity
    ? repository.admit(args[0], identity.sourceId, args[2])
    : null;
}
