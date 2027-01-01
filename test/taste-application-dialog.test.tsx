// @vitest-environment jsdom
import { fakeLottie } from './fixtures/fake-lottie';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
// What the dialog asks Kopi about, as the corner Kopi would be given it.
const kopiAsked = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../src/renderer/presentation/taste/kopi/GlobalKopi', () => ({
  useKopi: (source: string, request: unknown) => {
    kopiAsked.set(source, request);
  },
}));
import type {
  Application,
  ApplicationNote,
  StageEvent,
  StageKind,
} from '../src/shared/contracts/applications';
import type { OpportunityDetail } from '../src/shared/contracts/job-discovery';
import {
  ApplicationDialog,
  type LaterActions,
} from '../src/renderer/presentation/taste/pages/jobs/applications/ApplicationDialog';
import {
  highlightsOf,
  requirementsOf,
  timelineOf,
} from '../src/renderer/presentation/taste/pages/jobs/applications/applicationView';

// Made-up companies, roles and links only.
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = (d: number) =>
  `2026-12-${String(d).padStart(2, '0')}T00:00:00.000Z`;

function stage(
  n: number,
  k: number,
  stageKind: StageKind | null,
  d: number,
  source: StageEvent['source'] = 'user',
): StageEvent {
  return {
    id: id(1000 + n * 10 + k),
    applicationId: id(n),
    stageLabel: stageKind ?? 'Applied',
    stageKind,
    stageSubtype: null,
    occurredAt: day(d),
    recordedAt: day(d),
    source,
    sourceRef: null,
    sourceEvidence: null,
    correctsEventId: null,
  };
}

function application(n: number, stages: StageEvent[]): Application {
  const applied = stages.find((s) => s.stageKind === 'applied');
  return {
    id: id(n),
    companyName: `Company ${n}`,
    roleTitle: 'Product designer',
    location: null,
    jobUrl: null,
    appliedAt: applied ? applied.occurredAt.slice(0, 10) : null,
    createdAt: day(1),
    updatedAt: day(1),
    archivedAt: null,
    currentStage: stages[stages.length - 1],
  };
}

const field = (text: string) => ({ text, evidence: text });

function role(
  n: number,
  jd: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): OpportunityDetail {
  return {
    opportunityId: id(100 + n),
    applicationId: id(n),
    location: null,
    canonicalUrl: `https://jobs.example.test/${n}`,
    latestSource: null,
    match: { status: 'scored', coverage: 0.8, unmatched: ['Motion'] },
    extraction: {
      jd: {
        requiredSkills: [field('Figma'), field('Design systems')],
        preferredSkills: [field('figma'), field('Motion')],
        ...jd,
      },
    },
    ...extra,
  } as unknown as OpportunityDetail;
}

// One application at each status, in history's order.
const HISTORIES: Record<number, (StageKind | null)[]> = {
  1: ['saved'],
  2: ['saved', 'applied'],
  3: ['saved', 'applied', 'screening'],
  4: ['saved', 'applied', 'interview'],
  5: ['saved', 'applied', 'interview', 'offer'],
  6: ['saved', 'applied', 'rejected'],
  7: ['saved', 'applied', 'withdrawn'],
};

function stagesOf(n: number): StageEvent[] {
  return HISTORIES[n].map((kind, k) => stage(n, k, kind, 3 + k * 2));
}

describe('what the dialog shows', () => {
  it('leaves out facts the job ad doesn’t give', () => {
    const facts = highlightsOf(
      application(2, stagesOf(2)),
      role(2, {
        salaryText: field('£40,000 - £45,000'),
        workArrangement: field('Hybrid'),
        seniority: { value: 'Senior', evidence: '', reason: 'guess' },
      }),
    );

    expect(facts).toEqual([
      { label: 'Salary', value: '£40k – £45k' },
      { label: 'Work', value: 'Hybrid' },
      { label: 'Match', value: '80%' },
    ]);
  });

  it('ticks what the match finds in your profile, once each', () => {
    expect(requirementsOf(role(2))).toEqual([
      { text: 'Figma', shown: true },
      { text: 'Design systems', shown: true },
      { text: 'Motion', shown: false },
    ]);
  });

  it('ticks what you’ve told Kompas since', () => {
    const asks = requirementsOf(role(2), 'Skills: Motion');

    expect(asks.find((ask) => ask.text === 'Motion')?.shown).toBe(true);
  });

  it('without a scored match, ticks only what you’ve told Kompas', () => {
    const unscored = role(
      2,
      {},
      { match: { status: 'unscored', unmatched: [] } },
    );

    expect(requirementsOf(unscored).every((ask) => !ask.shown)).toBe(true);
    expect(
      requirementsOf(unscored, 'Skills: Figma').map((ask) => ask.shown),
    ).toEqual([true, false, false]);
  });

  it('starts the timeline over when an application went back to Ready', () => {
    const stages = [...stagesOf(3), stage(3, 7, 'saved', 20)];
    const steps = timelineOf({
      application: application(3, stages),
      stages,
      role: null,
      inboxWatched: false,
    });

    expect(steps.map((step) => step.title)).toEqual(['Apply', 'Hear back']);
  });

  it('ignores a stage that was corrected as wrong', () => {
    const wrong = stage(5, 4, 'offer', 12);
    const fixed = {
      ...stage(5, 5, 'interview', 12),
      correctsEventId: wrong.id,
    };
    const stages = [...stagesOf(2), wrong, fixed];
    const steps = timelineOf({
      application: application(5, stages),
      stages,
      role: null,
      inboxWatched: false,
    });

    expect(steps.map((step) => step.title)).toEqual([
      'Applied',
      'Interview',
      'Offer',
    ]);
  });

  it('moves back up the funnel instead of logging it again', async () => {
    // Applied, heard back, then moved back to Applied from the pill.
    const stages = [
      stage(3, 0, 'applied', 5),
      stage(3, 1, 'screening', 9),
      stage(3, 2, 'applied', 10),
    ];
    const steps = timelineOf({
      application: application(3, stages),
      stages,
      role: null,
      inboxWatched: false,
    });

    expect(steps.map((step) => [step.title, step.state])).toEqual([
      ['Applied', 'done'],
      ['Hear back', 'current'],
      ['Interview', 'next'],
    ]);
    // Dated when you first applied, not when it was moved back.
    expect(steps[0].label).toBe('5 DEC');
  });

  it('shows how far a closed application got', () => {
    const stages = [
      stage(6, 0, 'applied', 3),
      stage(6, 1, 'interview', 8),
      stage(6, 2, 'rejected', 12),
    ];
    const steps = timelineOf({
      application: application(6, stages),
      stages,
      role: null,
      inboxWatched: false,
    });

    expect(steps.map((step) => step.title)).toEqual([
      'Applied',
      'Interview',
      'Not this time',
    ]);
  });

  it('tags steps Kompas found in your inbox', () => {
    const stages = [
      stage(4, 0, 'applied', 3),
      stage(4, 1, 'interview', 9, 'email'),
    ];
    const current = timelineOf({
      application: application(4, stages),
      stages,
      role: null,
      inboxWatched: true,
    }).find((step) => step.state === 'current');

    expect(current?.fromEmail).toBe(true);
  });
});

describe('the application dialog', () => {
  let root: ReturnType<typeof createRoot>;
  let host: HTMLDivElement;
  let stages: Record<string, StageEvent[]>;
  let notes: Record<string, ApplicationNote[]>;
  let calls: { action: string; payload: Record<string, unknown> }[];
  let opened: string[];
  let profileSkills: string[];
  // Roles listed per page; the dialog pages through them all.
  let rolePages: string[][];

  const ids = Object.keys(HISTORIES).map((n) => id(Number(n)));

  const backend = vi.fn(
    async ({
      module,
      action,
      payload,
    }: {
      module: string;
      action: string;
      payload: Record<string, unknown>;
    }) => {
      const ok = (data: unknown) => ({ ok: true, data });
      calls.push({ action, payload });

      if (action === 'opportunities.list') {
        const page = Number(payload.cursor ?? 0);
        return ok({
          items: rolePages[page].map((n) => ({
            opportunityId: id(100 + Number(n)),
            applicationId: id(Number(n)),
          })),
          nextCursor: page + 1 < rolePages.length ? String(page + 1) : null,
        });
      }
      if (action === 'skills.list') return ok({ names: profileSkills });
      if (action === 'opportunities.get')
        return ok({
          item: role(Number((payload.opportunityId as string).slice(-3)) - 100),
        });
      if (module === 'applications' && action === 'get') {
        const applicationId = payload.id as string;
        const n = Number(applicationId.slice(-3));
        return ok({
          item: {
            application: application(n, stages[applicationId]),
            snapshot: null,
            stages: stages[applicationId],
            notes: notes[applicationId] ?? [],
            documents: [],
          },
        });
      }
      if (action === 'stages.record') {
        const applicationId = payload.applicationId as string;
        const n = Number(applicationId.slice(-3));
        const added = stage(
          n,
          stages[applicationId].length,
          payload.stageKind as StageKind,
          25,
        );
        stages[applicationId] = [...stages[applicationId], added];
        return ok({ item: added });
      }
      if (module === 'applications' && action === 'update')
        return ok({
          item: application(Number((payload.id as string).slice(-3)), []),
        });
      if (action === 'notes.create' || action === 'notes.update') {
        const note = {
          id: id(900),
          applicationId: payload.applicationId,
          stageEventId: null,
          body:
            (payload.body as string) ??
            (payload.patch as { body: string }).body,
          source: 'self_reported',
          observedAt: null,
          createdAt: day(20),
          updatedAt: day(20),
        };
        return ok({ item: note });
      }
      if (action === 'notes.remove') return ok({});
      if (action === 'open') return ok({});
      return { ok: false, error: { code: 'NOT_FOUND', message: 'stub' } };
    },
  );

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    stages = Object.fromEntries(
      Object.keys(HISTORIES).map((n) => [id(+n), stagesOf(+n)]),
    );
    notes = {};
    calls = [];
    opened = [];
    profileSkills = [];
    rolePages = [Object.keys(HISTORIES)];
    backend.mockClear();
    vi.stubGlobal('career', { request: backend });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(window, 'open').mockImplementation((url) => {
      opened.push(String(url));
      return null;
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const flush = async () => {
    for (let i = 0; i < 6; i += 1) await act(() => Promise.resolve());
  };

  async function show(
    index: number,
    props: { later?: LaterActions; inboxWatched?: boolean } = {},
  ) {
    const state = { index, closed: 0, changed: 0 };
    const render = () =>
      root.render(
        <ApplicationDialog
          ids={ids}
          index={state.index}
          onIndex={(next) => {
            state.index = next;
            render();
          }}
          onClose={() => (state.closed += 1)}
          onChanged={() => (state.changed += 1)}
          {...props}
        />,
      );
    act(render);
    await flush();
    return state;
  }

  const buttons = () =>
    [...host.querySelectorAll('.taste-timeline-actions button')].map(
      (button) => button.textContent,
    );

  const button = (name: string | RegExp) => {
    const found = [...host.querySelectorAll('button')].find((b) =>
      typeof name === 'string'
        ? b.textContent === name || b.getAttribute('aria-label') === name
        : name.test(b.textContent ?? '') ||
          name.test(b.getAttribute('aria-label') ?? ''),
    );
    if (!found) throw new Error(`No button ${String(name)}`);
    return found;
  };

  const click = async (target: Element) => {
    act(() => (target as HTMLElement).click());
    await flush();
  };

  it('shows the role, its facts and what your profile shows', async () => {
    await show(1);
    const text = host.textContent ?? '';

    expect(text).toContain('Company 2 · applied 5 Dec');
    expect(text).toContain('2 of 7');
    expect(text).toContain('Match80%');
    expect(text).toContain('your profile shows 2 of 3');
    expect(
      host.querySelector('a[href="https://jobs.example.test/2"]'),
    ).not.toBeNull();
  });

  it('ticks what your profile now shows', async () => {
    profileSkills = ['Motion'];
    await show(1);

    expect(host.textContent).toContain('your profile shows 3 of 3');
  });

  it('has Kompas ask about what your profile doesn’t show yet', async () => {
    await show(1);

    const request = kopiAsked.get('application') as {
      page: string;
      priority: number;
      skills: string[];
      cvFor?: string;
    };
    expect(request).toMatchObject({
      page: 'profile',
      priority: 1,
      skills: ['Motion'],
    });
    // Answers fill out the profile; on #25 they don't reach a CV.
    expect(request.cvFor).toBeUndefined();
  });

  it('finds the role behind an application across pages of roles', async () => {
    rolePages = [
      ['1', '3', '4'],
      ['2', '5', '6', '7'],
    ];
    await show(1);

    expect(calls.filter((c) => c.action === 'opportunities.list').length).toBe(
      2,
    );
    expect(
      calls.find((c) => c.action === 'opportunities.get')?.payload,
    ).toEqual({ opportunityId: id(102) });
    expect(host.textContent).toContain('Match80%');
  });

  it('shows no role for an application made by hand', async () => {
    rolePages = [['1', '3']];
    await show(1);

    expect(host.textContent).toContain('Company 2 · applied 5 Dec');
    expect(host.textContent).not.toContain('Match');
  });

  it('offers only the actions that work today, per status', async () => {
    const shown: string[][] = [];
    for (let index = 0; index < ids.length; index += 1) {
      await show(index);
      shown.push(buttons() as string[]);
    }

    expect(shown).toEqual([
      ['Apply on Company 1 ↗'],
      ['I’ve heard back'],
      [],
      [],
      [],
      [],
      [],
    ]);
  });

  it('shows a later action once its handler is connected', async () => {
    const later: LaterActions = {
      trackAutomatically: vi.fn(),
      openEmail: vi.fn(),
      draftReply: vi.fn(),
      practiseInterview: vi.fn(),
      addToCalendar: vi.fn(),
      talkItThrough: vi.fn(),
      askForFeedback: vi.fn(),
      seeSimilarRoles: vi.fn(),
    };
    const shown: string[][] = [];
    for (let index = 1; index < ids.length; index += 1) {
      await show(index, { later });
      shown.push(buttons() as string[]);
    }

    expect(shown).toEqual([
      ['Track automatically', 'I’ve heard back'],
      ['Open the email', 'Draft a reply with Kompas'],
      ['Practise a mock interview', 'Add to calendar'],
      ['Talk it through with Kompas', 'Open the email'],
      ['Ask for feedback', 'See similar roles'],
      ['See similar roles'],
    ]);

    await click(button('See similar roles'));
    expect(later.seeSimilarRoles).toHaveBeenCalledWith(id(7));
  });

  it('drops Track automatically while the inbox is watched', async () => {
    await show(1, {
      later: { trackAutomatically: vi.fn() },
      inboxWatched: true,
    });

    expect(buttons()).toEqual(['I’ve heard back']);
    expect(host.textContent).toContain('Watching your inbox');
    expect(host.textContent).toContain('WATCHING');
  });

  it('applies: opens the job ad and marks it Applied', async () => {
    const state = await show(0);
    await click(button('Apply on Company 1 ↗'));

    expect(opened).toEqual(['https://jobs.example.test/1']);
    expect(
      calls.find((c) => c.action === 'stages.record')?.payload,
    ).toMatchObject({
      applicationId: id(1),
      stageKind: 'applied',
    });
    expect(state.changed).toBe(1);
    expect(host.textContent).toContain('Hear back');
  });

  it('moves an application from the status pill', async () => {
    const state = await show(1);
    await click(button(/Change status/));
    await click(button(/Interview/));

    expect(
      calls.find((c) => c.action === 'stages.record')?.payload,
    ).toMatchObject({
      applicationId: id(2),
      stageKind: 'interview',
    });
    expect(state.changed).toBe(1);
    expect(host.querySelector('.taste-pill')?.textContent).toBe('Interview');
  });

  it('walks Kompas back up when the status moves back', async () => {
    await show(2);
    const titles = () =>
      [...host.querySelectorAll('.taste-timeline-title')].map((title) =>
        title.textContent?.replace('FROM EMAIL', ''),
      );
    const kopi = () => host.querySelector('.taste-timeline-kopi');
    expect(titles()).toContain('Heard back');
    expect(kopi()?.hasAttribute('data-walking')).toBe(false);

    await click(button(/Change status/));
    await click(button(/^Applied/));

    expect(titles()).toEqual(['Applied', 'Hear back', 'Interview']);
    expect(kopi()?.hasAttribute('data-walking')).toBe(true);
  });

  it('steps through applications with the arrows and keys', async () => {
    const state = await show(0);

    expect(button('Previous application').disabled).toBe(true);
    await click(button('Next application'));
    expect(state.index).toBe(1);
    expect(host.textContent).toContain('2 of 7');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    await flush();
    expect(state.index).toBe(2);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    });
    await flush();
    expect(state.index).toBe(1);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(state.closed).toBe(1);
  });

  it('stops at the last application', async () => {
    await show(ids.length - 1);
    expect(button('Next application').disabled).toBe(true);
  });

  const type = (value: string) => {
    const box = host.querySelector('textarea') as HTMLTextAreaElement;
    const set = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    act(() => {
      set?.call(box, value);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return box;
  };

  const blur = async (box: HTMLTextAreaElement) => {
    act(() => box.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await flush();
  };

  it('saves a new note when you leave the box', async () => {
    await show(1);
    await blur(type('Recruiter is Sam'));

    expect(calls.find((c) => c.action === 'notes.create')?.payload).toEqual({
      applicationId: id(2),
      body: 'Recruiter is Sam',
      source: 'self_reported',
    });
    expect(host.textContent).toContain('Saved');
  });

  it('updates the note, and removes it once emptied', async () => {
    notes[id(2)] = [
      {
        id: id(950),
        applicationId: id(2),
        stageEventId: null,
        body: 'Old note',
        source: 'self_reported',
        observedAt: null,
        createdAt: day(4),
        updatedAt: day(4),
      },
    ];
    await show(1);
    expect((host.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'Old note',
    );

    await blur(type('New note'));
    expect(calls.find((c) => c.action === 'notes.update')?.payload).toEqual({
      applicationId: id(2),
      id: id(950),
      patch: { body: 'New note' },
    });

    await blur(type(''));
    expect(calls.find((c) => c.action === 'notes.remove')?.payload).toEqual({
      applicationId: id(2),
      id: id(900),
    });
  });

  it('saves a typed note before stepping to the next application', async () => {
    await show(1);
    type('Follow up Friday');
    await click(button('Next application'));

    expect(
      calls.find((c) => c.action === 'notes.create')?.payload,
    ).toMatchObject({
      applicationId: id(2),
      body: 'Follow up Friday',
    });
  });
});
