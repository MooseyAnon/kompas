import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GenerationScheduler,
  type GenerationEntry,
} from '../src/main/modules/inference/generation-scheduler';
import type {
  GenerationResult,
  InferenceErrorCode,
} from '../src/shared/contracts';
import { generationResultSchema } from '../src/shared/contracts';
import { TelemetryService } from '../src/main/modules/telemetry/telemetry.service';

function entry(
  priority: GenerationEntry['execution']['priority'] = 'normal',
  overrides: Partial<GenerationEntry> = {},
): GenerationEntry {
  return {
    callerModule: 'interviews',
    providerId: 'mock',
    modelId: 'mock-static',
    messages: [{ role: 'user', content: 'private canary' }],
    execution: { priority },
    ...overrides,
  };
}

function outcome(
  e: GenerationEntry,
  code?: InferenceErrorCode,
): GenerationResult {
  return {
    requestId: e.requestId!,
    providerId: e.providerId,
    modelId: e.modelId,
    status: code ? 'failed' : 'completed',
    output: code ? null : 'private answer',
    toolCalls: [],
    usage: null,
    ...(code ? { error: { code, message: 'safe' } } : {}),
  };
}

async function tick() {
  await new Promise((r) => setTimeout(r, 0));
}

describe('inference priority scheduler', () => {
  it('accepts existing camelCase domain identifiers such as cvImports and jobDiscovery', async () => {
    const dispatch = vi.fn(async (e: GenerationEntry) => outcome(e));
    const scheduler = new GenerationScheduler(dispatch);
    for (const callerModule of ['cvImports', 'jobDiscovery']) {
      expect(
        (await scheduler.submit(entry('background', { callerModule }))).status,
      ).toBe('completed');
    }
    expect(dispatch).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });
  it('never preempts active work, overtakes queued work and preserves FIFO within priority', async () => {
    const started: string[] = [];
    const releases: Array<() => void> = [];
    let active = 0;
    const scheduler = new GenerationScheduler(async (e) => {
      started.push(e.messages[0].content);
      active++;
      expect(active).toBe(1);
      await new Promise<void>((resolve) => releases.push(resolve));
      active--;
      return outcome(e);
    });
    const submit = (
      priority: GenerationEntry['execution']['priority'],
      name: string,
    ) =>
      scheduler.submit(
        entry(priority, { messages: [{ role: 'user', content: name }] }),
      );
    const first = submit('background', 'running');
    const normal = submit('normal', 'normal');
    const high1 = submit('interactive', 'high1');
    const high2 = submit('interactive', 'high2');
    const low = submit('background', 'low');
    expect(started).toEqual(['running']);
    for (const name of ['high1', 'high2', 'normal', 'low']) {
      releases.shift()!();
      await tick();
      expect(started.at(-1)).toBe(name);
    }
    releases.shift()!();
    expect(
      (await Promise.all([first, normal, high1, high2, low])).every(
        (r) => r.status === 'completed',
      ),
    ).toBe(true);
    scheduler.stop();
  });

  it('cancels queued submissions without dispatch and propagates active abort once', async () => {
    let activeSignal: AbortSignal | undefined;
    const dispatch = vi.fn(async (e: GenerationEntry, signal: AbortSignal) => {
      activeSignal = signal;
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      return outcome(e);
    });
    const scheduler = new GenerationScheduler(dispatch);
    const id = crypto.randomUUID();
    const first = scheduler.submit(entry('normal', { requestId: id }));
    const queuedId = crypto.randomUUID();
    const second = scheduler.submit(
      entry('interactive', { requestId: queuedId }),
    );
    expect(scheduler.cancel(queuedId).outcome).toBe('cancelled');
    expect((await second).status).toBe('cancelled');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(scheduler.cancel(id).outcome).toBe('cancelled');
    expect(activeSignal?.aborted).toBe(true);
    expect((await first).status).toBe('cancelled');
    scheduler.stop();
  });

  it.each([0, 1, 2] as const)(
    'exhausts exactly %i configured retries',
    async (maxRetries) => {
      const dispatch = vi.fn(async (e: GenerationEntry) =>
        outcome(e, 'PROVIDER_UNAVAILABLE'),
      );
      const scheduler = new GenerationScheduler(dispatch);
      const result = await scheduler.submit(
        entry('normal', {
          execution: { priority: 'normal', retry: { maxRetries } },
        }),
      );
      expect(dispatch).toHaveBeenCalledTimes(maxRetries + 1);
      expect(result).toMatchObject({
        status: 'failed',
        attemptsMade: maxRetries + 1,
        maxRetries,
        lastErrorCode: 'PROVIDER_UNAVAILABLE',
        error: { code: 'RETRIES_EXHAUSTED' },
      });
      scheduler.stop();
    },
  );

  it('retries transient worker failure, but not terminal errors or any tool-enabled attempt', async () => {
    const dispatch = vi.fn(async (e: GenerationEntry) =>
      outcome(
        e,
        dispatch.mock.calls.length === 1 ? 'WORKER_EXITED' : undefined,
      ),
    );
    const scheduler = new GenerationScheduler(dispatch);
    expect(await scheduler.submit(entry())).toMatchObject({
      status: 'completed',
      attemptsMade: 2,
    });
    for (const code of [
      'CAPABILITY_UNSUPPORTED',
      'INTERNAL',
      'MODEL_NOT_FOUND',
    ] as const) {
      const terminal = vi.fn(async (e: GenerationEntry) => outcome(e, code));
      const single = new GenerationScheduler(terminal);
      expect((await single.submit(entry())).error?.code).toBe(code);
      expect(terminal).toHaveBeenCalledTimes(1);
      single.stop();
    }
    const tool = vi.fn(async (e: GenerationEntry) =>
      outcome(e, 'WORKER_EXITED'),
    );
    const guarded = new GenerationScheduler(tool);
    expect(
      (
        await guarded.submit(
          entry('normal', { toolNames: ['examples.write_note'] }),
        )
      ).error?.code,
    ).toBe('WORKER_EXITED');
    expect(tool).toHaveBeenCalledTimes(1);
    guarded.stop();
    scheduler.stop();
  });

  it('cancels backoff and shutdown clears queued work', async () => {
    const dispatch = vi.fn(async (e: GenerationEntry) =>
      outcome(e, 'PROVIDER_UNAVAILABLE'),
    );
    const scheduler = new GenerationScheduler(dispatch);
    const id = crypto.randomUUID();
    const first = scheduler.submit(entry('normal', { requestId: id }));
    await tick();
    const second = scheduler.submit(entry());
    scheduler.cancel(id);
    scheduler.stop();
    expect((await first).status).toBe('cancelled');
    expect((await second).status).toBe('cancelled');
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('counts queue time in the deadline and never dispatches an expired entry', async () => {
    let release!: () => void;
    const dispatch = vi.fn(async (e: GenerationEntry) => {
      if (dispatch.mock.calls.length === 1)
        await new Promise<void>((r) => {
          release = r;
        });
      return outcome(e);
    });
    const scheduler = new GenerationScheduler(dispatch);
    const first = scheduler.submit(entry());
    const queued = scheduler.submit(
      entry('interactive', { limits: { timeoutMs: 100 } }),
    );
    expect(await queued).toMatchObject({
      status: 'failed',
      attemptsMade: 0,
      error: { code: 'TIMEOUT' },
    });
    release();
    expect((await first).status).toBe('completed');
    expect(dispatch).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  it.each([
    'PROVIDER_UNAVAILABLE',
    'INVALID_RESPONSE',
    'INVALID_SCHEMA',
  ] as const)(
    'keeps terminal events single and ordered after %s',
    async (code) => {
      const events: string[] = [];
      let attempts = 0;
      const scheduler = new GenerationScheduler(async (e, _signal, onEvent) => {
        attempts++;
        onEvent?.({
          kind: 'delta',
          requestId: e.requestId!,
          seq: 1,
          at: new Date().toISOString(),
          text: 'answer',
        });
        return outcome(e, attempts === 1 ? code : undefined);
      });
      const result = await scheduler.submit(
        entry('normal', {
          execution: {
            priority: 'normal',
            onEvent: (event) => events.push(`${event.seq}:${event.kind}`),
          },
        }),
      );
      expect(result).toMatchObject({ status: 'completed', attemptsMade: 2 });
      expect(events).toEqual(['1:delta', '2:delta', '3:completed']);
      expect(scheduler.cancel(result.requestId).outcome).toBe(
        'already_finished',
      );
      scheduler.stop();
    },
  );

  it('settles cancellation only once when a provider ignores abort and returns success late', async () => {
    let release!: () => void;
    const events: string[] = [];
    const dispatch = vi.fn(async (e: GenerationEntry) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return outcome(e);
    });
    const scheduler = new GenerationScheduler(dispatch);
    const id = crypto.randomUUID();
    const result = scheduler.submit(
      entry('normal', {
        requestId: id,
        execution: {
          priority: 'normal',
          onEvent: (event) => events.push(event.kind),
        },
      }),
    );
    const queued = scheduler.submit(entry('background'));
    expect(scheduler.cancel(id).outcome).toBe('cancelled');
    expect(scheduler.cancel(id).outcome).toBe('already_finished');
    expect((await result).status).toBe('cancelled');
    scheduler.stop();
    expect((await queued).status).toBe('cancelled');
    release();
    await tick();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['cancelled']);
  });
});

describe('independent inference output retries', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  function dispatchFailures(failures: InferenceErrorCode[]) {
    const remaining = [...failures];
    return vi.fn(async (request: GenerationEntry) =>
      outcome(request, remaining.shift()),
    );
  }

  it.each(['INVALID_RESPONSE', 'INVALID_SCHEMA'] as const)(
    'retries %s once even with zero configured transient retries',
    async (code) => {
      const dispatch = dispatchFailures([code]);
      const scheduler = new GenerationScheduler(dispatch);
      const resultPromise = scheduler.submit(
        entry('normal', {
          execution: { priority: 'normal', retry: { maxRetries: 0 } },
        }),
      );

      await vi.runAllTimersAsync();

      expect(await resultPromise).toMatchObject({
        status: 'completed',
        attemptsMade: 2,
        maxRetries: 0,
        invalidOutputRetriesUsed: 1,
      });
      expect(dispatch).toHaveBeenCalledTimes(2);
      scheduler.stop();
    },
  );

  it.each([
    ['INVALID_RESPONSE', 'INVALID_RESPONSE'],
    ['INVALID_SCHEMA', 'INVALID_SCHEMA'],
    ['INVALID_RESPONSE', 'INVALID_SCHEMA'],
    ['INVALID_SCHEMA', 'INVALID_RESPONSE'],
  ] as const)(
    'shares one output retry across %s then %s',
    async (first, final) => {
      const dispatch = dispatchFailures([first, final]);
      const scheduler = new GenerationScheduler(dispatch);
      const resultPromise = scheduler.submit(entry());

      await vi.runAllTimersAsync();

      expect(await resultPromise).toMatchObject({
        status: 'failed',
        attemptsMade: 2,
        maxRetries: 2,
        invalidOutputRetriesUsed: 1,
        error: { code: final, message: 'safe' },
      });
      expect(dispatch).toHaveBeenCalledTimes(2);
      scheduler.stop();
    },
  );

  interface MixedRetryCase {
    name: string;
    maxRetries: 0 | 1 | 2;
    failures: InferenceErrorCode[];
    attempts: number;
    finalCode?: InferenceErrorCode;
    outputRetries: number;
  }

  it.each([
    {
      name: 'output then transient',
      maxRetries: 1,
      failures: ['INVALID_RESPONSE', 'PROVIDER_UNAVAILABLE'],
      attempts: 3,
      outputRetries: 1,
    },
    {
      name: 'transient then output',
      maxRetries: 1,
      failures: ['WORKER_EXITED', 'INVALID_SCHEMA'],
      attempts: 3,
      outputRetries: 1,
    },
    {
      name: 'output before both transient retries',
      maxRetries: 2,
      failures: ['INVALID_SCHEMA', 'PROVIDER_UNAVAILABLE', 'WORKER_EXITED'],
      attempts: 4,
      outputRetries: 1,
    },
    {
      name: 'output after both transient retries',
      maxRetries: 2,
      failures: ['WORKER_UNAVAILABLE', 'TIMEOUT', 'INVALID_RESPONSE'],
      attempts: 4,
      outputRetries: 1,
    },
    {
      name: 'output between transient retries',
      maxRetries: 2,
      failures: ['PROVIDER_UNAVAILABLE', 'INVALID_SCHEMA', 'WORKER_EXITED'],
      attempts: 4,
      outputRetries: 1,
    },
    {
      name: 'transient retry does not reset the output budget',
      maxRetries: 2,
      failures: ['INVALID_RESPONSE', 'PROVIDER_UNAVAILABLE', 'INVALID_SCHEMA'],
      attempts: 3,
      outputRetries: 1,
      finalCode: 'INVALID_SCHEMA',
    },
    {
      name: 'output retry does not reset the transient budget',
      maxRetries: 1,
      failures: ['PROVIDER_UNAVAILABLE', 'INVALID_SCHEMA', 'WORKER_EXITED'],
      attempts: 3,
      outputRetries: 1,
      finalCode: 'RETRIES_EXHAUSTED',
    },
    {
      name: 'output does not spend a disabled transient budget',
      maxRetries: 0,
      failures: ['INVALID_RESPONSE', 'PROVIDER_UNAVAILABLE'],
      attempts: 2,
      outputRetries: 1,
      finalCode: 'RETRIES_EXHAUSTED',
    },
    {
      name: 'unused output retry cannot recover a transient failure',
      maxRetries: 0,
      failures: ['PROVIDER_UNAVAILABLE'],
      attempts: 1,
      outputRetries: 0,
      finalCode: 'RETRIES_EXHAUSTED',
    },
    {
      name: 'transient exhaustion after four attempts',
      maxRetries: 2,
      failures: [
        'INVALID_RESPONSE',
        'WORKER_EXITED',
        'TIMEOUT',
        'WORKER_UNAVAILABLE',
      ],
      attempts: 4,
      outputRetries: 1,
      finalCode: 'RETRIES_EXHAUSTED',
    },
    {
      name: 'output exhaustion after four attempts',
      maxRetries: 2,
      failures: [
        'WORKER_EXITED',
        'TIMEOUT',
        'INVALID_RESPONSE',
        'INVALID_SCHEMA',
      ],
      attempts: 4,
      outputRetries: 1,
      finalCode: 'INVALID_SCHEMA',
    },
    {
      name: 'permanent failure after output retry',
      maxRetries: 2,
      failures: ['INVALID_SCHEMA', 'CAPABILITY_UNSUPPORTED'],
      attempts: 2,
      outputRetries: 1,
      finalCode: 'CAPABILITY_UNSUPPORTED',
    },
  ] satisfies MixedRetryCase[])('$name', async (testCase) => {
    const dispatch = dispatchFailures(testCase.failures);
    const scheduler = new GenerationScheduler(dispatch);
    const resultPromise = scheduler.submit(
      entry('normal', {
        execution: {
          priority: 'normal',
          retry: { maxRetries: testCase.maxRetries },
        },
      }),
    );

    await vi.runAllTimersAsync();
    const result = await resultPromise;

    expect(dispatch).toHaveBeenCalledTimes(testCase.attempts);
    expect(result).toMatchObject({
      status: testCase.finalCode ? 'failed' : 'completed',
      attemptsMade: testCase.attempts,
      maxRetries: testCase.maxRetries,
      invalidOutputRetriesUsed: testCase.outputRetries,
    });
    expect(result.error?.code).toBe(testCase.finalCode);
    expect(generationResultSchema.safeParse(result).success).toBe(true);

    if (testCase.finalCode === 'RETRIES_EXHAUSTED') {
      expect(result.lastErrorCode).toBe(testCase.failures.at(-1));
    }
    scheduler.stop();
  });

  it.each(['INVALID_RESPONSE', 'INVALID_SCHEMA'] as const)(
    'does not replay a tool-enabled call after %s',
    async (code) => {
      const dispatch = dispatchFailures([code]);
      const scheduler = new GenerationScheduler(dispatch);
      const result = await scheduler.submit(
        entry('normal', {
          toolNames: ['examples.echo'],
        }),
      );

      expect(result).toMatchObject({
        status: 'failed',
        attemptsMade: 1,
        invalidOutputRetriesUsed: 0,
        error: { code, message: 'safe' },
      });
      expect(dispatch).toHaveBeenCalledOnce();
      scheduler.stop();
    },
  );

  it('keeps the original request and signal while reducing the remaining timeout', async () => {
    const dispatch = vi.fn(
      async (
        request: GenerationEntry,
        _signal: AbortSignal,
        _onEvent: unknown,
        _timeoutMs: number,
      ) => {
        if (dispatch.mock.calls.length === 1) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          return outcome(request, 'INVALID_RESPONSE');
        }
        return outcome(request);
      },
    );
    const scheduler = new GenerationScheduler(dispatch);
    const requestId = crypto.randomUUID();
    const resultPromise = scheduler.submit(
      entry('normal', {
        requestId,
        limits: { timeoutMs: 500 },
      }),
    );

    await vi.runAllTimersAsync();

    expect(await resultPromise).toMatchObject({
      requestId,
      status: 'completed',
    });
    expect(dispatch).toHaveBeenCalledTimes(2);
    const [first, second] = dispatch.mock.calls;
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);
    expect(first[3]).toBe(500);
    expect(second[3]).toBe(350);
    scheduler.stop();
  });

  it.each(['cancel', 'stop'] as const)(
    '%s during output backoff does not dispatch or spend the selected retry',
    async (action) => {
      const dispatch = dispatchFailures(['INVALID_RESPONSE']);
      const scheduler = new GenerationScheduler(dispatch);
      const requestId = crypto.randomUUID();
      const events: string[] = [];
      const resultPromise = scheduler.submit(
        entry('normal', {
          requestId,
          execution: {
            priority: 'normal',
            onEvent: (event) => events.push(event.kind),
          },
        }),
      );

      await vi.advanceTimersByTimeAsync(0);
      if (action === 'cancel') scheduler.cancel(requestId);
      else scheduler.stop();

      expect(await resultPromise).toMatchObject({
        status: 'cancelled',
        attemptsMade: 1,
        invalidOutputRetriesUsed: 0,
      });
      await vi.runAllTimersAsync();
      expect(dispatch).toHaveBeenCalledOnce();
      expect(events).toEqual(['cancelled']);
      scheduler.stop();
    },
  );

  it('does not reset the deadline or spend an output retry when too little time remains', async () => {
    const dispatch = vi.fn(async (request: GenerationEntry) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return outcome(request, 'INVALID_SCHEMA');
    });
    const scheduler = new GenerationScheduler(dispatch);
    const resultPromise = scheduler.submit(
      entry('normal', {
        limits: { timeoutMs: 200 },
        execution: { priority: 'normal', retry: { maxRetries: 0 } },
      }),
    );

    await vi.runAllTimersAsync();

    expect(await resultPromise).toMatchObject({
      status: 'failed',
      attemptsMade: 1,
      invalidOutputRetriesUsed: 0,
      error: { code: 'TIMEOUT' },
    });
    expect(dispatch).toHaveBeenCalledOnce();
    scheduler.stop();
  });

  it('settles an expired output retry once and includes its attempt accounting', async () => {
    const events: string[] = [];
    const dispatch = vi.fn(
      async (request: GenerationEntry, signal: AbortSignal) => {
        if (dispatch.mock.calls.length === 1)
          return outcome(request, 'INVALID_RESPONSE');

        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        return outcome(request);
      },
    );
    const scheduler = new GenerationScheduler(dispatch);
    const resultPromise = scheduler.submit(
      entry('normal', {
        limits: { timeoutMs: 500 },
        execution: {
          priority: 'normal',
          onEvent: (event) => events.push(event.kind),
        },
      }),
    );

    await vi.runAllTimersAsync();

    expect(await resultPromise).toMatchObject({
      status: 'failed',
      attemptsMade: 2,
      invalidOutputRetriesUsed: 1,
      error: { code: 'TIMEOUT' },
    });
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(events).toEqual(['failed']);
    scheduler.stop();
  });

  it('reports independent retry counters in metadata-only telemetry', async () => {
    const telemetry = new TelemetryService();
    const record = vi.spyOn(telemetry, 'record');
    const dispatch = dispatchFailures([
      'PROVIDER_UNAVAILABLE',
      'INVALID_SCHEMA',
      'WORKER_EXITED',
    ]);
    const scheduler = new GenerationScheduler(dispatch, telemetry);
    const resultPromise = scheduler.submit(entry());

    await vi.runAllTimersAsync();
    await resultPromise;

    expect(record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: 'scheduler.completed',
        detail: expect.objectContaining({
          attemptsMade: 4,
          retriesUsed: 3,
          transientRetriesUsed: 2,
          invalidOutputRetriesUsed: 1,
        }),
      }),
    );
    expect(JSON.stringify(record.mock.calls)).not.toContain('private canary');
    expect(JSON.stringify(record.mock.calls)).not.toContain('private answer');
    scheduler.stop();
  });
});
