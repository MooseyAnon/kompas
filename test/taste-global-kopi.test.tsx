// @vitest-environment jsdom
import { fakeLottie } from './lottie-mock';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
import {
  KopiProvider,
  useKopi,
  type KopiPage,
  type KopiRequest,
} from '../src/renderer/presentation/taste/kopi/GlobalKopi';
import { EXIT_MS } from '../src/renderer/presentation/taste/skills/SkillChat';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

const button = (text: string) =>
  [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(text),
  )!;

const wait = async (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });

/** A page asking Kopi something, as the deck and Profile do. */
function Asker({
  source,
  request,
}: {
  source: string;
  request: KopiRequest | null;
}) {
  useKopi(source, request);
  return null;
}

type Askers = { source: string; request: KopiRequest | null }[];

async function show(page: KopiPage, askers: Askers) {
  await act(async () =>
    root.render(
      <KopiProvider page={page}>
        {askers.map((asker) => (
          <Asker key={asker.source} {...asker} />
        ))}
      </KopiProvider>,
    ),
  );
}

const role = (n: number, skills: string[]): Askers[number] => ({
  source: 'deck',
  request: { page: 'discovery', topic: `role:${n}`, skills, beside: true },
});

type Call = {
  module: string;
  action: string;
  payload: Record<string, unknown>;
};
let calls: Call[];

beforeEach(() => {
  calls = [];
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const ok = (data: unknown) => ({ ok: true, data });
  vi.stubGlobal('career', {
    request: vi.fn(async ({ module, action, payload }: Call) => {
      calls.push({ module, action, payload });
      if (action === 'skills.list') return ok({ names: [] });
      // Two roles with CVs: one applied for, one only saved.
      if (module === 'cvs' && action === 'list')
        return ok({
          items: [{ opportunityId: 'applied' }, { opportunityId: 'saved' }],
        });
      if (action === 'opportunities.get')
        return ok({
          item: {
            opportunityId: payload.opportunityId,
            applicationId: payload.opportunityId === 'applied' ? 'a1' : null,
          },
        });
      if (action === 'opportunities.refreshMatch') return ok({ item: {} });
      if (action === 'experiences.list') return ok({ items: [] });
      if (action === 'experiences.create') return ok({ item: {} });
      return {
        ok: false,
        error: { code: 'NOT_FOUND', message: 'x', correlationId: 'x' },
      };
    }),
  });
  window.localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('one Kopi above every page', () => {
  it('keeps her question when you move on to another role', async () => {
    await show('discovery', [role(1, ['CAD'])]);
    await wait(4000);
    expect(container.textContent).toContain('Hey, heard of CAD before?');

    await show('discovery', [role(2, ['Rust'])]);
    expect(container.textContent).toContain('Hey, heard of CAD before?');
    expect(container.querySelectorAll('.taste-chat')).toHaveLength(1);
  });

  it('asks about the new role next, without the long rest', async () => {
    await show('discovery', [role(1, ['CAD'])]);
    await wait(4000);
    await act(async () => button('Nope').click());
    await wait(4000);
    await wait(EXIT_MS);
    expect(container.textContent).toBe('');

    // Resting for 25s, but a new role brings her back after a beat.
    await show('discovery', [role(2, ['Rust'])]);
    await wait(4000);
    expect(container.textContent).toContain('Hey, heard of Rust before?');
  });

  it('isn’t reset by Generate CV: its questions come after this one', async () => {
    await show('discovery', [role(1, ['CAD'])]);
    await wait(4000);

    const followUp: Askers[number] = {
      source: 'followUp',
      request: {
        page: 'discovery',
        everywhere: true,
        topic: 'cv:1',
        skills: ['Rust'],
        cvFor: 'Fernway',
        eager: true,
        limit: 4,
      },
    };
    await show('discovery', [role(1, ['CAD']), followUp]);
    expect(container.textContent).toContain('Hey, heard of CAD before?');
  });

  it('comes with you to Profile, mid-question', async () => {
    const profile: Askers[number] = {
      source: 'profile',
      request: { page: 'profile', topic: 'profile', skills: ['Sketching'] },
    };
    await show('discovery', [role(1, ['CAD']), profile]);
    await wait(4000);

    await show('profile', [role(1, ['CAD']), profile]);
    expect(container.textContent).toContain('Hey, heard of CAD before?');
    expect(
      container.querySelector('.taste-kopi-layer')?.hasAttribute('data-hidden'),
    ).toBe(false);
  });

  it('waits out of sight while a window is open, then carries on', async () => {
    await show('discovery', [role(1, ['CAD'])]);
    await wait(4000);
    const layer = () => container.querySelector('.taste-kopi-layer')!;

    await show('discovery', [
      {
        source: 'deck',
        request: { ...role(1, ['CAD']).request!, hidden: true },
      },
    ]);
    expect(layer().hasAttribute('data-hidden')).toBe(true);
    expect(container.textContent).toContain('Hey, heard of CAD before?');

    await show('discovery', [role(1, ['CAD'])]);
    expect(layer().hasAttribute('data-hidden')).toBe(false);
  });

  it('asks about an open window’s topic over the page’s own', async () => {
    const profile: Askers[number] = {
      source: 'profile',
      request: { page: 'profile', topic: 'profile', skills: ['Sketching'] },
    };
    const dialog: Askers[number] = {
      source: 'application',
      request: {
        page: 'profile',
        priority: 1,
        topic: 'application:2',
        skills: ['Data-informed design'],
        cvFor: 'Brightpath',
      },
    };
    await show('profile', [profile, dialog]);
    await wait(4000);

    expect(container.textContent).toContain('Data-informed design');
  });

  it('sends answers to the page that asked', async () => {
    const learned = vi.fn();
    const asking = (n: number, onLearned?: () => void): Askers[number] => ({
      source: 'deck',
      request: {
        ...role(n, ['5+ years of product design experience']).request!,
        onLearned,
      },
    });
    await show('discovery', [asking(1, learned)]);
    await wait(4000);
    await act(async () => button('Yes').click());

    expect(learned).toHaveBeenCalledWith(
      '5+ years of product design experience',
    );
  });

  it('re-scores the roles you’ve applied to after an answer', async () => {
    await show('discovery', [
      role(1, ['5+ years of product design experience']),
    ]);
    await wait(4000);
    expect(calls.some((c) => c.action === 'opportunities.refreshMatch')).toBe(
      false,
    );

    await act(async () => button('Yes').click());
    await act(async () => {});

    const rescored = calls
      .filter((c) => c.action === 'opportunities.refreshMatch')
      .map((c) => c.payload.opportunityId);
    expect(rescored).toEqual(['applied']);
  });
});
