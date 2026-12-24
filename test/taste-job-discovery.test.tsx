// @vitest-environment jsdom
import { fakeLottie } from './lottie-mock';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
import type {
  OpportunityDetail,
  OpportunitySummary,
} from '../src/shared/contracts/job-discovery';
import { JobDiscovery } from '../src/renderer/presentation/taste/discovery/JobDiscovery';
import {
  roleCardOf,
  roleLine,
  summaryOf,
} from '../src/renderer/presentation/taste/discovery/roleCard';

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
let tailored: unknown[] = [];
let backend: ReturnType<typeof vi.fn>;
let listFails: boolean;
let runSettled: boolean;
let detailFails: boolean;
let tracked: boolean;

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
  tracked = false;
  tailored = [];
  records = [
    summary(1, 0.5),
    summary(2, 0.88),
    { ...summary(3, null), extractionStatus: 'no_verified_capture' },
  ];
  backend = vi.fn(
    async ({
      action,
      payload,
    }: {
      action: string;
      payload: Record<string, string>;
    }) => {
      if (action === 'runs.list')
        return { ok: true, data: { items: [], nextCursor: null } };
      if (action === 'tailor') {
        tailored = [
          {
            id: id(90),
            opportunityId: payload.opportunityId,
            roleTitle: 'Design Intern',
            company: 'Studio',
            status: 'writing',
            errorCode: null,
            pdfDocumentId: null,
            docxDocumentId: null,
            usedModel: false,
            createdAt: '2026-12-16T10:00:00.000Z',
            updatedAt: '2026-12-16T10:00:00.000Z',
          },
        ];
        return { ok: true, data: { item: tailored[0] } };
      }
      if (action === 'list' && !payload?.category)
        return { ok: true, data: { items: tailored } };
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
        return { ok: true, data: { item: detail(item) } };
      }
      if (action === 'opportunities.decide' && tracked)
        return {
          ok: false,
          error: {
            code: 'CONFLICT',
            message: 'This opportunity is already tracked as an application.',
            correlationId: id(99),
          },
        };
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

  it('moves on after Generate CV even when the CV already tracked the role', async () => {
    tracked = true;
    await render();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.taste-generate')!.click(),
    );
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');
    expect(
      container
        .querySelector('[data-testid="taste-role-card"]')
        ?.getAttribute('data-cv'),
    ).toBe('idle');
    expect(container.querySelector('.taste-generate')?.textContent).toContain(
      'Generate CV',
    );
    expect(container.textContent).not.toContain('wasn’t saved');
  });

  it('a role filed with Generate CV leaves the row for good', async () => {
    await render();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.taste-generate')!.click(),
    );
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');
    expect(container.querySelector('[data-place="-1"]')).toBeNull();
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

  it('generates, files the card into the CV folder and moves on', async () => {
    await render();
    const generate = () =>
      container.querySelector<HTMLButtonElement>('.taste-generate')!;
    await act(async () => generate().click());
    expect(generate().textContent).toContain('Generating…');

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(decisions()).toEqual([[id(2), 'saved']]);
    expect(container.querySelector('h1')?.textContent).toBe('Design Intern 1');
    expect(container.textContent).toContain('1 tailored CV');
    expect(
      backend.mock.calls.find(([input]) => input.action === 'tailor')![0],
    ).toMatchObject({ module: 'cvs', payload: { opportunityId: id(2) } });

    // The folder opens onto the CVs, this one still being written.
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.taste-folder')!.click(),
    );
    expect(container.textContent).toContain('Writing it for you…');

    // "See role" brings back the role's card, over the folder.
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('.taste-cvs-see-role')!
        .click(),
    );
    const card = container.querySelector('.taste-role-dialog')!;
    expect(card.getAttribute('aria-label')).toBe('Design Intern 2 role card');
    expect(card.querySelector('.taste-role-card')).not.toBeNull();
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Close the role card"]')!
        .click(),
    );
    expect(container.querySelector('.taste-role-dialog')).toBeNull();
    expect(container.querySelector('.taste-cvs')).not.toBeNull();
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
