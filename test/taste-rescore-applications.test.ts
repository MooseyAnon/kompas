// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rescoreApplications } from '../src/renderer/presentation/taste/tracker/rescoreApplications';

type Call = { action: string; payload: Record<string, unknown> };

describe('re-scoring your applications', () => {
  let calls: Call[];
  let lists: number;

  beforeEach(() => {
    calls = [];
    lists = 0;
    const ok = (data: unknown) => ({ ok: true, data });
    vi.stubGlobal('career', {
      request: vi.fn(
        async ({ module, action, payload }: Call & { module: string }) => {
          calls.push({ action, payload });
          if (module === 'cvs' && action === 'list') {
            lists += 1;
            return ok({
              items: [{ opportunityId: 'o1' }, { opportunityId: 'o1' }],
            });
          }
          if (action === 'opportunities.get')
            return ok({ item: { opportunityId: 'o1', applicationId: 'a1' } });
          if (action === 'opportunities.refreshMatch')
            return payload.opportunityId === 'o1'
              ? ok({ item: {} })
              : {
                  ok: false,
                  error: {
                    code: 'NOT_FOUND',
                    message: 'x',
                    correlationId: 'x',
                  },
                };
          return {
            ok: false,
            error: { code: 'NOT_FOUND', message: 'x', correlationId: 'x' },
          };
        },
      ),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('re-scores each applied role once', async () => {
    await rescoreApplications();

    const rescored = calls.filter(
      (c) => c.action === 'opportunities.refreshMatch',
    );
    expect(rescored.map((c) => c.payload.opportunityId)).toEqual(['o1']);
  });

  it('runs one more round, not one per answer, when answers come fast', async () => {
    const first = rescoreApplications();
    rescoreApplications();
    rescoreApplications();
    await first;

    expect(lists).toBe(2);
  });
});
