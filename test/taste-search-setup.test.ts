// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { aimSearch } from '../src/renderer/presentation/taste/search/searchSetup';
import { newJobDiscoveryConfiguration } from '../src/shared/contracts/job-discovery';
import {
  answerWith,
  calls,
  failure,
  id,
  ok,
  useTasteTestPage,
} from './fixtures/taste-backend';

useTasteTestPage();

describe('Taste search setup', () => {
  it('updates a search saved with limits this version no longer allows', async () => {
    const old = newJobDiscoveryConfiguration();
    const stale = {
      ...old,
      name: 'Design',
      intent: { ...old.intent, targetRoles: ['Senior product designer'] },
      run: { ...old.run, maxNewCandidates: 999 },
    };
    answerWith(({ action, payload }) => {
      if (action === 'savedSearches.list')
        return ok({ items: [{ id: id(8), config: stale }], nextCursor: null });
      if (action === 'savedSearches.update')
        return ok({ item: { id: id(8), ...payload } });
      return failure();
    });

    await aimSearch({ roles: ['Product designer'], level: 'Senior' });
    const sent = calls('savedSearches.update')[0].payload as {
      config: {
        run: { maxNewCandidates: number };
        intent: { targetRoles: string[] };
      };
    };
    expect(sent.config.run.maxNewCandidates).toBe(old.run.maxNewCandidates);
    expect(sent.config.intent.targetRoles).toEqual([
      'Product designer',
      'Senior product designer',
    ]);
  });
});
