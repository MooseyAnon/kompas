import { expect, it } from 'vitest';
import { createDiscoveryDependencies } from '../src/main/discovery-dependencies';
import { AdapterRegistry } from '../src/main/modules/web/adapter-registry';
import { WebService } from '../src/main/modules/web/web.service';

it.each([
  {},
  { CAREER_SMOKE: '1' },
  { CW_DISCOVERY_FIXTURE: '1' },
  { CAREER_SMOKE: '0', CW_DISCOVERY_FIXTURE: '1' },
])('retains the shared Web service without both fixture flags: %j', (env) => {
  const web = new WebService({ registry: new AdapterRegistry([]) });

  expect(createDiscoveryDependencies(web, env)).toEqual({ web });
});
