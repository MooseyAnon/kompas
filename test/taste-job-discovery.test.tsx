// @vitest-environment jsdom
import { fakeLottie } from './fixtures/fake-lottie';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
import type {
  OpportunityDetail,
  OpportunitySummary,
} from '../src/shared/contracts/job-discovery';
import { JobDiscovery } from '../src/renderer/presentation/taste/pages/home/JobDiscovery';
import {
  roleCardOf,
  roleLine,
  summaryOf,
} from '../src/renderer/presentation/taste/pages/home/roleCard';

const now = '2026-12-14T00:00:00.000Z';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const grounded = (text: string) => ({ text, evidence: text });

function summary(n: number, coverage: number | null): OpportunitySummary {
  return {
    opportunityId: id(n),
    title: `Design Intern ${n}`,
    company: `Studio ${n}`,
    location: 'London',
    latestSource: null,
    decision: 'new',
    applicationId: null,
    verified: true,
    extractionStatus: 'ready',
    matchStatus: coverage === null ? 'unscored' : 'scored',
    coverage,
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
  };
}

function detail(item: OpportunitySummary): OpportunityDetail {
  return {
    ...item,
    sources: [],
    sourcesTruncated: false,
    canonicalUrl: null,
    verifiedCaptureId: id(90),
    verifiedAt: now,
    postingText:
      'Help people find local clubs and teams through a mobile app. Join a small product team and contribute to one feature. Apply now.',
    postingTextTruncated: false,
    extraction: {
      id: id(91),
      captureId: id(90),
      status: 'extracted',
      errorCode: null,
      diagnostics: [],
      provenance: null,
      startedAt: now,
      finishedAt: now,
      jd: {
        schemaVersion: 1,
        classification: 'job_description',
        title: grounded(item.title),
        company: grounded(item.company ?? ''),
        location: grounded('London'),
        responsibilities: [
          grounded('Research - interview users and map where they get stuck'),
        ],
        requiredSkills: [
          grounded('Figma basics'),
          grounded('UK work permission'),
        ],
        preferredSkills: [],
        educationRequirements: [],
        minimumYearsExperience: null,
        seniority: null,
        estimatedExperienceBand: null,
        employmentType: grounded('Full time'),
        workArrangement: grounded('Remote'),
        salaryText: grounded('£26k'),
        benefits: [grounded('Weekly feedback: working in a design team')],
        inferences: [],
      },
    },
    match: null,
    skillFreshness: null,
  };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let records: OpportunitySummary[];
let backend: ReturnType<typeof vi.fn>;
let listFails: boolean;
let runSettled: boolean;
let detailFails: boolean;
// Where CV tailoring has got to, and whether roles' pages were read.
let tailoringPhase: 'selecting' | 'review';
let unreadable: boolean;

function progress() {
  return {
    runId: id(80),
    phase: tailoringPhase,
    current: 1,
    total: 2,
    rewritten: tailoringPhase === 'review' ? 2 : 0,
    unchanged: 0,
    failed: 0,
    issue: null,
  };
}

const snapshot = {
  displayName: 'Sam',
  templateId: 'classic',
  content: { version: 1, personal: { name: 'Sam' } },
};

const decisions = () =>
  backend.mock.calls
    .map(
      ([input]) => input as { action: string; payload: Record<string, string> },
    )
    .filter((call) => call.action === 'opportunities.decide')
    .map((call) => [call.payload.opportunityId, call.payload.decision]);

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });

  listFails = false;
  runSettled = false;
  detailFails = false;
  tailoringPhase = 'selecting';
  unreadable = false;
  records = [
    summary(1, 0.5),
    summary(2, 0.88),
    { ...summary(3, null), extractionStatus: 'no_verified_capture' },
  ];
  backend = vi.fn(
    async ({
      module,
      action,
      payload,
    }: {
      module: string;
      action: string;
      payload: Record<string, string>;
    }) => {
      if (module === 'cvTailoring') {
        if (action === 'finish') return { ok: true, data: { snapshot } };
        if (action === 'cancel') return { ok: true, data: { cancelled: true } };
        return { ok: true, data: progress() };
      }
      if (action === 'cv.generatedIds') return { ok: true, data: [] };
      if (action === 'cv.templates')
        return { ok: true, data: [{ id: 'classic', displayName: 'Classic' }] };
      if (action === 'cv.preview') return { ok: true, data: { html: 'CV' } };
      if (module === 'documents' && action === 'list')
        return { ok: true, data: { items: [] } };
      if (action === 'runs.list')
        return { ok: true, data: { items: [], nextCursor: null } };
      if (action === 'savedSearches.list')
        return {
          ok: true,
          data: {
            items: [{ id: id(50), config: { active: true } }],
            nextCursor: null,
          },
        };
      if (action === 'savedSearches.update')
        return {
          ok: true,
          data: { item: { id: payload.id, config: payload.config } },
        };
      if (action === 'runs.start')
        return { ok: true, data: { item: { id: id(60) } } };
      if (action === 'runs.workflow.execute')
        return { ok: true, data: { accepted: true } };
      if (action === 'runs.workflow.state.get')
        return {
          ok: true,
          data: {
            state: {
              id: id(60),
              status: runSettled ? 'completed' : 'running',
              workActive: !runSettled,
              counts: {
                admitted: 3,
                verified: 2,
                jdReady: 1,
                matched: 1,
                failed: 0,
              },
            },
          },
        };
      if (action === 'opportunities.list') {
        if (listFails)
          return {
            ok: false,
            error: { code: 'INTERNAL', message: 'x', correlationId: id(99) },
          };
        return {
          ok: true,
          data: {
            items: records.filter((item) => item.decision === 'new'),
            nextCursor: null,
          },
        };
      }
      if (action === 'opportunities.get') {
        if (detailFails)
          return {
            ok: false,
            error: {
              code: 'INTERNAL',
              message: 'Detail broke',
              correlationId: id(99),
            },
          };
        const item = records.find(
          (r) => r.opportunityId === payload.opportunityId,
        )!;
        const found = detail(item);
        return {
          ok: true,
          data: {
            item: unreadable ? { ...found, verifiedCaptureId: null } : found,
          },
        };
      }
      if (action === 'opportunities.decide') {
        const item = records.find(
          (r) => r.opportunityId === payload.opportunityId,
        )!;
        item.decision = payload.decision as OpportunitySummary['decision'];
        return { ok: true, data: { item } };
      }
      return {
        ok: false,
        error: { code: 'NOT_FOUND', message: 'x', correlationId: id(99) },
      };
    },
  );
  vi.stubGlobal('career', { request: backend });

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

async function render(tutorial = false) {
  await act(async () => root.render(<JobDiscovery tutorial={tutorial} />));
}

async function press(key: string) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
  await act(async () => {
    vi.advanceTimersByTime(500);
  });
}

describe('Taste job discovery', () => {
  it('opens on the best match, swipes through, then reveals roles found since', async () => {
    await render(true);
    expect(container.textContent).not.toContain('We’ve picked');

    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 2');
    // A cover flow: the roles still to come wait on the right, turned
    // away (just their cards, no words), ending with the caught-up card.
    expect(container.querySelector('[data-place="1"]')).not.toBeNull();
    expect(container.querySelector('[data-place="1"]')?.textContent).toBe('');
    // Just out of onboarding: the swipe demo plays on the card.
    expect(container.querySelector('.taste-swipe-hint')).not.toBeNull();
    expect(container.textContent).toContain('88% match');
    expect(container.textContent).toContain('£26k');
    expect(container.textContent).toContain('Figma basics');

    // → (or dragging left) moves on, passing on the role.
    await press('ArrowRight');
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');
    // The first swipe ends the demo for good.
    expect(container.querySelector('.taste-swipe-hint')).toBeNull();
    // The role passed slides to the left of the row.
    expect(container.querySelectorAll('[data-place="-1"]')).toHaveLength(1);

    // ← (or dragging right) brings it back and takes back the pass.
    await press('ArrowLeft');
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 2');
    expect(container.querySelectorAll('[data-place="-1"]')).toHaveLength(0);
    await press('ArrowLeft');
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 2');

    await press('ArrowRight');
    records.push(summary(4, 0.3), summary(5, 0.6), summary(6, 0.7));
    await press('ArrowRight');
    expect(decisions()).toEqual([
      [id(2), 'dismissed'],
      [id(2), 'new'],
      [id(2), 'dismissed'],
      [id(1), 'dismissed'],
    ]);
    expect(container.textContent).toContain('We’ve picked +3 jobs for you');

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-testid="taste-reveal"]')!
        .click(),
    );
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 6');
    expect(container.textContent).toContain('70% match');
    expect(
      container.querySelector('.taste-match')?.hasAttribute('data-low'),
    ).toBe(false);
    await press('ArrowRight');
    expect(container.querySelectorAll('[data-place="-1"]')).toHaveLength(1);
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 5');
    await press('ArrowRight');
    expect(
      container.querySelector('.taste-match')?.getAttribute('data-low'),
    ).toBe('true');
    expect(container.textContent).toContain('What you’ll get');
  });

  it('goes straight to all caught up when nothing new is readable', async () => {
    records = [{ ...summary(3, null), extractionStatus: 'failed' }];
    await render();
    expect(container.textContent).toContain('All caught up.');
    expect(container.textContent).toContain('Grow my pool of roles');
    // Nothing filed yet, so no CV folder.
    expect(container.querySelector('.taste-folder')).toBeNull();

    const done = vi.fn();
    await act(async () => root.render(<JobDiscovery onDoneForDay={done} />));
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent?.startsWith('Done for the day'))!
        .click(),
    );
    expect(done).toHaveBeenCalled();
  });

  it('offers a retry when roles cannot be loaded', async () => {
    listFails = true;
    await render();
    expect(container.textContent).toContain('Your roles couldn’t be loaded.');

    listFails = false;
    runSettled = false;
    detailFails = false;
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === 'Try again')!
        .click(),
    );
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 2');
  });
});

describe('Taste saving and failures', () => {
  it('shows no swipe demo when simply opening the app again', async () => {
    await render();
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 2');
    expect(container.querySelector('.taste-swipe-hint')).toBeNull();
  });

  it('saves with the bookmark without moving on, and doesn’t save twice', async () => {
    await render();

    const save = () =>
      container.querySelector<HTMLButtonElement>('.taste-save')!;
    await act(async () => save().click());
    expect(save().getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 2');

    await press('ArrowRight');
    expect(decisions()).toEqual([[id(2), 'saved']]);
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');
  });

  it('explains a role that can’t be opened and lets you skip it', async () => {
    detailFails = true;
    await render();
    expect(container.textContent).toContain('This role couldn’t be opened.');
    expect(container.textContent).toContain('Detail broke');

    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === 'Skip it')!
        .click(),
    );
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');
    expect(decisions()).toEqual([]);
  });
});

describe('Taste CV tailoring', () => {
  beforeEach(() => {
    // jsdom has no modal top layer for the CV editor's dialog.
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value: vi.fn() },
      close: { configurable: true, value: vi.fn() },
    });
  });

  // After every test's own clean-up, which closes the editor.
  afterAll(() => {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  });

  const calls = (action: string) =>
    backend.mock.calls
      .map(([input]) => input)
      .filter(
        (input) => input.module === 'cvTailoring' && input.action === action,
      );

  const generate = () =>
    container.querySelector<HTMLButtonElement>('.taste-generate');

  async function generateCv() {
    await render();
    await act(async () => generate()!.click());
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
  }

  async function openFolder() {
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.taste-folder')!.click(),
    );
  }

  it('saves the role, then tailors a CV to it and files the card', async () => {
    await generateCv();

    expect(decisions()).toEqual([[id(2), 'saved']]);
    expect(calls('start')[0].payload).toEqual({
      opportunityId: id(2),
      captureId: id(90),
      extractionId: id(91),
    });
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');
    expect(container.textContent).toContain('1 tailored CV');
    // One CV at a time.
    expect(generate()!.disabled).toBe(true);
    expect(generate()!.textContent).toContain('Writing another CV…');

    await openFolder();
    expect(container.textContent).toContain('Design Intern 2');
    expect(container.textContent).toContain(
      'Picking your best evidence · 1 of 2',
    );
  });

  it('opens the finished draft in the CV editor, named for the role', async () => {
    tailoringPhase = 'review';
    await generateCv();
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    await openFolder();
    expect(container.textContent).toContain('2 rewritten');
    const check = [...container.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Check & save',
    )!;
    await act(async () => check.click());

    expect(calls('finish')[0].payload).toEqual({
      runId: id(80),
      keepOriginalForFailures: false,
    });
    const name = container.querySelector<HTMLInputElement>('.cv-editor input');
    expect(name?.value).toBe('Design Intern 2 – Studio 2');
  });

  it('lets the run go when cancelled', async () => {
    await generateCv();
    await openFolder();
    const cancel = [...container.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Cancel',
    )!;
    await act(async () => cancel.click());

    expect(calls('cancel')[0].payload).toEqual({ runId: id(80) });
    expect(container.textContent).toContain(
      'Hit Generate CV on a role and it’ll land here',
    );
  });

  it('offers no Generate CV for a role whose page wasn’t read', async () => {
    unreadable = true;
    await render();

    expect(generate()).toBeNull();
  });
});

describe('Taste search', () => {
  it('runs the active saved search, shows progress, then reveals the new roles', async () => {
    records = [];
    await render();

    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === 'Grow my pool of roles')!
        .click(),
    );
    const finder = container.querySelector(
      '[role="dialog"][aria-label="Find roles"]',
    )!;
    expect(finder.getAttribute('role')).toBe('dialog');
    const roleInput = finder.querySelector<HTMLInputElement>(
      'input[aria-label="Roles"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(roleInput, 'Product designer');
      roleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      roleInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    await act(async () =>
      Array.from(finder.querySelectorAll('button'))
        .find((b) => b.textContent === 'Hybrid')!
        .click(),
    );
    await act(async () =>
      Array.from(finder.querySelectorAll('button'))
        .find((b) => b.textContent === 'Find my next role')!
        .click(),
    );
    const update = backend.mock.calls
      .map(([input]) => input)
      .find((input) => input.action === 'savedSearches.update');
    expect(update.payload.config.intent.targetRoles).toEqual([
      'Product designer',
    ]);
    expect(update.payload.config.intent.keywords).toContain('Hybrid');
    const actions = backend.mock.calls.map(([input]) => input.action);
    expect(actions).toContain('runs.start');
    expect(actions).toContain('runs.workflow.execute');
    expect(container.textContent).toContain('1 of 3 roles ready to swipe');

    records = [summary(1, 0.5)];
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === 'See the 1 ready so far')!
        .click(),
    );
    // Roles found during a search open straight onto the cards.
    expect(container.textContent).not.toContain('We’ve picked');
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');

    runSettled = true;
    await act(async () => {
      vi.advanceTimersByTime(2600);
    });
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');
  });
});

describe('Taste role card content', () => {
  it('splits a short lead-in from list lines', () => {
    expect(roleLine('Research - interview users')).toEqual({
      lead: 'Research',
      rest: 'interview users',
    });
    expect(
      roleLine('A very long opening clause that keeps going - then more'),
    ).toEqual({
      lead: null,
      rest: 'A very long opening clause that keeps going - then more',
    });
  });

  it('keeps the summary to whole sentences', () => {
    expect(
      summaryOf('Join a small product team and ship one feature. Apply now.'),
    ).toBe('Join a small product team and ship one feature.');
    expect(summaryOf(null)).toBeNull();
    expect(
      summaryOf(
        'Skip to main content Jobs Sign in Create free account Home / Jobs / London. Design and ship features in the Emma app with engineers.',
      ),
    ).toBe('Design and ship features in the Emma app with engineers.');
  });

  it('skips menus, footers and hiring steps picked up with the page', () => {
    // A job board's menu and footer run into the company's first line.
    expect(
      summaryOf(
        'Scroll Launchpad Jobs Search Blog Advertise Blog • Help • Support • Legal © 2026 Peerlist, Inc. We are building the system financial advisors will run on for the next decade. Own the design in your product area, from problem definition to shipping.',
        { title: 'Product Designer', company: 'Nevis' },
      ),
    ).toBe(
      'We are building the system financial advisors will run on for the next decade.',
    );
    // A hiring-process intro, with the title glued on, then the role.
    expect(
      summaryOf(
        'Product Designer\nOur Hiring Process Stage 1 Video Exchange 📽 👋 Our Product Design Lead, Tom, has recorded a quick intro and put together a few questions to help kick things off.\nAbout the role\nYou’ll design the tools our engineers use to ship hardware faster.',
        { title: 'Product Designer', company: 'Zinc' },
      ),
    ).toBe(
      'You’ll design the tools our engineers use to ship hardware faster.',
    );
    // Only menus and hiring steps: nothing rather than junk.
    expect(
      summaryOf(
        'Product Designer Our Hiring Process Stage 1 Video Exchange 📽 👋 Our Product Design Lead, Tom, has recorded a quick intro and put together a few questions to help kick things off.',
        { title: 'Product Designer', company: 'Zinc' },
      ),
    ).toBeNull();
  });

  it('reads tags, sections and match from the extraction', () => {
    const card = roleCardOf({ ...detail(summary(1, 0.79)) });
    expect(card.matchPercent).toBe(79);
    expect(card.tags.map((tag) => tag.text)).toEqual([
      '£26k',
      'London',
      'Remote',
      'Full time',
    ]);
    expect(card.doing[0]).toEqual({
      lead: 'Research',
      rest: 'interview users and map where they get stuck',
    });
    expect(card.learning[0].lead).toBe('Weekly feedback');
    expect(card.lookingFor).toEqual(['Figma basics', 'UK work permission']);
  });
});
