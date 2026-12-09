import type { AppServices } from './core/registry';
import {
  discoverySmokeAtsTransport,
  discoverySmokeWeb,
} from './modules/job-discovery/smoke-web';

/** Select startup adapters together so fixture discovery stays fully offline. */
export function createDiscoveryDependencies(
  web: NonNullable<AppServices['web']>,
  env: NodeJS.ProcessEnv = process.env,
): NonNullable<AppServices['jobDiscovery']> {
  const useSmokeFixture =
    env.CAREER_SMOKE === '1' && env.CW_DISCOVERY_FIXTURE === '1';

  if (useSmokeFixture) {
    return {
      web: discoverySmokeWeb(env.CW_DISCOVERY_FIXTURE_JOBS === '1'),
      atsTransport: discoverySmokeAtsTransport,
    };
  }

  return { web };
}
