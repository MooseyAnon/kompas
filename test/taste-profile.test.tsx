// @vitest-environment jsdom
import { fakeLottie } from './fixtures/fake-lottie';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());

// The settings window has its own tests; here it only needs to open and close.
vi.mock(
  '../src/renderer/presentation/taste/pages/settings/SettingsWindow',
  () => ({
    SettingsWindow: ({ onClose }: { onClose: () => void }) => (
      <div data-testid="taste-settings">
        <button type="button" onClick={onClose}>
          Close settings
        </button>
      </div>
    ),
  }),
);
import type { Application } from '../src/shared/contracts/applications';
import { TasteShell } from '../src/renderer/presentation/taste/TasteShell';
import { salaryTag } from '../src/renderer/presentation/taste/pages/home/roleCard';
import {
  daysWithUs,
  idCardLook,
  sentApplications,
  gardenMood,
  gardenOf,
  sentThisMonth,
  shortDate,
  stampTime,
} from '../src/renderer/presentation/taste/pages/profile/profileStats';

/** The Taste shell, already set up. */
const Shell = ({ welcome }: { welcome?: boolean }) => (
  <TasteShell setupDone onSetupDone={() => undefined} welcome={welcome} />
);

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function application(n: number, company: string, at: string): Application {
  return {
    id: id(n),
    companyName: company,
    roleTitle: 'Design intern',
    location: null,
    jobUrl: null,
    appliedAt: at,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    currentStage: {
      id: id(100 + n),
      applicationId: id(n),
      stageLabel: 'Applied',
      stageKind: null,
      stageSubtype: null,
      occurredAt: at,
      recordedAt: at,
      source: 'user',
      sourceRef: null,
      sourceEvidence: null,
      correctsEventId: null,
    },
  };
}

describe('Taste profile numbers', () => {
  const now = new Date(2026, 11, 16, 15, 0);
  const sent = [
    application(1, 'Plaid', new Date(2026, 11, 16, 14, 50).toISOString()),
    application(2, 'Monzo', new Date(2026, 11, 3, 10, 0).toISOString()),
    application(3, 'Wise', new Date(2026, 11, 3, 11, 0).toISOString()),
    application(4, 'Old', new Date(2026, 10, 28, 9, 0).toISOString()),
  ];

  it('counts this month and grows a flower per active day', () => {
    expect(sentThisMonth(sent, now)).toBe(3);

    const garden = gardenOf(sent, now);
    expect(garden.month).toBe('DECEMBER');
    expect(garden.activeDays).toBe(2);
    // December 2026 starts on a Tuesday: one blank Monday first.
    expect(garden.days[0]).toBeNull();
    expect(garden.days[1]).toEqual({ day: 1, sent: 0 });
    expect(garden.days[3]).toEqual({ day: 3, sent: 2 });
    expect(garden.days.length % 7).toBe(0);
    expect(gardenMood(2)).toBe('KEEP IT GROWING');
    expect(gardenMood(5)).toBe('YOU’RE ON FIRE!');
  });

  it('dates the ID card and stamps the history', () => {
    expect(shortDate('2025-08-12T10:00:00.000Z')).toBe('12.08.25');
    expect(daysWithUs(new Date(2026, 11, 1).toISOString(), now)).toBe(15);
    expect(stampTime(new Date(2026, 11, 16, 15, 0), now)).toBe('NOW');
    expect(stampTime(new Date(2026, 11, 16, 14, 48), now)).toBe('12 MIN AGO');
    expect(stampTime(new Date(2026, 11, 16, 12, 0), now)).toBe('3 H AGO');
    expect(stampTime(new Date(2026, 11, 11, 9, 42), now)).toBe('FRI 09:42');
    expect(stampTime(new Date(2026, 10, 2), now)).toBe('2 NOV');
  });

  it('gives each person their own ID card and counts only sent applications', () => {
    const mine = idCardLook('00000000-0000-4000-8000-000000000001');
    expect(idCardLook('00000000-0000-4000-8000-000000000001')).toEqual(mine);
    const looks = new Set(
      Array.from({ length: 30 }, (_, n) => {
        const look = idCardLook(`profile-${n}`);
        return `${look.colour.frame}/${look.pattern}`;
      }),
    );
    expect(looks.size).toBeGreaterThan(5);

    // Today minus the day you joined, whatever the hour: 0 on the day.
    expect(daysWithUs(new Date(2026, 11, 16, 23, 59).toISOString(), now)).toBe(
      0,
    );
    expect(daysWithUs(new Date(2026, 11, 15, 23, 59).toISOString(), now)).toBe(
      1,
    );

    const stage = (stageKind: string) =>
      ({ stageKind }) as Application['currentStage'];
    const base = {
      appliedAt: null,
      archivedAt: null,
    } as unknown as Application;
    expect(
      sentApplications([
        { ...base, currentStage: stage('saved') },
        { ...base, currentStage: stage('applied') },
        { ...base, appliedAt: now.toISOString(), currentStage: stage('saved') },
        {
          ...base,
          archivedAt: now.toISOString(),
          currentStage: stage('applied'),
        },
      ]),
    ).toHaveLength(2);
  });

  it('keeps salary tags to the figures', () => {
    expect(salaryTag('£47,000 – £55,000 annual salary')).toBe('£47k – £55k');
    expect(salaryTag('Going rate £39,388 a year')).toBe('£40k');
    expect(salaryTag('£26k')).toBe('£26k');
    expect(salaryTag('51750 - 53250 £/year (est.)')).toBe('£52k – £54k');
    expect(salaryTag('$120,000-$140,000 USD')).toBe('$120k – $140k');
    expect(salaryTag('£15.50 per hour')).toBe('£15.50/hr');
    expect(salaryTag('£450 per day')).toBe('£450/day');
    expect(salaryTag('Competitive')).toBe('Competitive');
  });
});

describe('Taste profile page and navigation', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let backend: ReturnType<typeof vi.fn>;
  const created = new Date(Date.now() - 41 * 24 * 60 * 60 * 1000);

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
    const data: Record<string, unknown> = {
      'profile.get': {
        profile: {
          id: id(1),
          displayName: 'Jellybelly123',
          currentStage: null,
          currentRole: null,
          location: null,
          summary: null,
          createdAt: created.toISOString(),
          updatedAt: created.toISOString(),
        },
      },
      'targets.list': {
        items: [
          {
            id: id(2),
            profileId: id(1),
            roleTitle: 'Junior Product designer',
            targetLevel: null,
            sector: null,
            location: null,
            active: true,
            createdAt: created.toISOString(),
            updatedAt: created.toISOString(),
          },
        ],
      },
      'skills.list': { names: ['Prototyping', 'User research'] },
      list: { items: [] },
      'opportunities.list': { items: [], nextCursor: null },
      'runs.list': { items: [], nextCursor: null },
    };
    backend = vi.fn(
      async ({ module, action }: { module: string; action: string }) => {
        if (module === 'applications' && action === 'list')
          return {
            ok: true,
            data: {
              items: [
                application(1, 'Plaid', new Date().toISOString()),
                application(2, 'Anthropic', created.toISOString()),
              ],
              nextCursor: null,
            },
          };
        if (action in data) return { ok: true, data: data[action] };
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
    vi.unstubAllGlobals();
  });

  it('reads a CV that waited for Kompas’s brain once the download lands', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let modelReady = false;
    const answer = backend.getMockImplementation()!;
    backend.mockImplementation(
      async (input: { module: string; action: string }) => {
        const ok = (data: unknown) => ({ ok: true, data });
        // They finished setup before the model downloaded.
        if (input.module === 'cvImports' && input.action === 'list')
          return ok({
            items: [
              {
                id: id(8),
                status: 'failed',
                diagnostics: { errorCode: 'MODEL_UNAVAILABLE' },
              },
            ],
          });
        if (input.module === 'cvImports' && input.action === 'retry')
          return ok({ item: { id: id(8), status: 'processing' } });
        if (input.action === 'hardware.get')
          return ok({ platform: 'darwin', totalMemoryBytes: 16 * 1024 ** 3 });
        if (input.action === 'provider.health')
          return ok({ item: { runtimeVersion: '0.12.3' } });
        if (input.action === 'models.list')
          return ok({
            items: modelReady
              ? [
                  {
                    providerId: 'ollama',
                    id: 'qwen3.5:4b',
                    displayName: 'Qwen',
                    locality: 'local',
                    installed: true,
                  },
                ]
              : [],
          });
        if (input.action === 'settings.get')
          return ok({
            settings: { mode: 'local_only', providerId: null, modelId: null },
            resolvedModel: null,
            warnings: [],
          });
        if (input.action === 'settings.update') return ok({ settings: {} });
        return answer(input);
      },
    );
    const retries = () =>
      backend.mock.calls.filter(([input]) => input.action === 'retry');

    await act(async () => root.render(<Shell welcome={false} />));
    expect(retries()).toHaveLength(0);

    modelReady = true;
    await act(async () => {
      vi.advanceTimersByTime(15000);
    });
    expect(retries()[0][0].payload).toEqual({ importId: id(8) });
    vi.useRealTimers();
  });

  it('opens Profile with red, comes back with yellow and home with green', async () => {
    await act(async () => root.render(<Shell welcome={false} />));
    const back = () =>
      container.querySelector<HTMLButtonElement>('.taste-nav-back')!;
    expect(back().disabled).toBe(true);

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Profile"]')!
        .click(),
    );
    const text = container.textContent ?? '';
    expect(text).toContain('Jellybelly123');
    expect(text).toContain('Junior Product designer');
    expect(text).toContain('41Days with us');
    expect(text).toContain('Applied2Roles');
    expect(text).toContain('PROTOTYPING');
    expect(text).toContain('Plaid');
    expect(text).toContain('NAMEJellybelly123');
    expect(text).toContain('DREAM JOBJunior Product designer');
    // A placeholder until member numbers are handed out in order (#22).
    expect(text).toContain('MEMBER NO. —');
    expect(container.querySelector('.taste-angry')).toBeNull();
    expect(text).toContain('0 files');
    expect(back().disabled).toBe(false);

    await act(async () => back().click());
    expect(container.textContent).not.toContain('Jellybelly123');
    expect(back().disabled).toBe(true);

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Profile"]')!
        .click(),
    );
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Home"]')!
        .click(),
    );
    expect(container.textContent).not.toContain('Jellybelly123');
    expect(back().disabled).toBe(true);
  });

  it('leaves an application at interview for interview practice', async () => {
    const answer = backend.getMockImplementation()!;
    backend.mockImplementation(
      async (input: {
        module: string;
        action: string;
        payload: { id: string };
      }) => {
        if (input.module !== 'applications' || input.action !== 'get')
          return answer(input);
        const at = created.toISOString();
        const item = application(1, 'Plaid', at);
        const stage = {
          ...item.currentStage!,
          stageKind: 'interview' as const,
          stageLabel: 'Interview',
        };
        return {
          ok: true,
          data: {
            item: {
              application: { ...item, currentStage: stage },
              snapshot: null,
              stages: [stage],
              notes: [],
              documents: [],
            },
          },
        };
      },
    );
    const practise = vi.fn();
    const { Profile } =
      await import('../src/renderer/presentation/taste/pages/profile/Profile');
    await act(async () =>
      root.render(<Profile onPractiseInterview={practise} />),
    );
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.taste-stamps-open')!.click(),
    );
    const practiseButton = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Practise a mock interview',
    )!;
    await act(async () => practiseButton.click());

    expect(practise).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="dialog"].taste-app')).toBeNull();
  });

  it('opens an application from its stamp, and lifts the one shown', async () => {
    await act(async () => root.render(<Shell welcome={false} />));
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Profile"]')!
        .click(),
    );
    const stamps = () => [
      ...container.querySelectorAll<HTMLLIElement>('.taste-stamps li'),
    ];
    const lifted = () =>
      stamps().findIndex((stamp) => stamp.hasAttribute('data-active'));
    expect(lifted()).toBe(-1);

    await act(async () =>
      stamps()[0].querySelector<HTMLButtonElement>('button')!.click(),
    );
    const dialog = () => container.querySelector('[role="dialog"].taste-app');
    expect(dialog()?.textContent).toContain('1 of 2');
    expect(lifted()).toBe(0);

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Next application"]')!
        .click(),
    );
    expect(dialog()?.textContent).toContain('2 of 2');
    expect(lifted()).toBe(1);

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Close"]')!
        .click(),
    );
    expect(dialog()).toBeNull();
    expect(lifted()).toBe(-1);
  });

  it('opens Settings from the gear on the ID card', async () => {
    window.localStorage.setItem('kompas.theme', 'taste');
    await act(async () => root.render(<Shell welcome={false} />));
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Profile"]')!
        .click(),
    );
    const settings = () =>
      document.querySelector('[data-testid="taste-settings"]');
    const kopiHidden = () =>
      container.querySelector('.taste-kopi-layer')!.hasAttribute('data-hidden');
    expect(settings()).toBeNull();
    expect(kopiHidden()).toBe(false);

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('.taste-id [aria-label="Settings"]')!
        .click(),
    );
    expect(settings()).not.toBeNull();
    expect(window.localStorage.getItem('kompas.theme')).toBe('taste');
    // Kopi waits, so her bubble isn't over the window.
    expect(kopiHidden()).toBe(true);

    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          '[data-testid="taste-settings"] button',
        )!
        .click(),
    );
    expect(settings()).toBeNull();
    expect(kopiHidden()).toBe(false);
  });

  it('opens with their ID card dropping in, then dawn on the roles', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    await act(async () => root.render(<Shell />));
    const welcome = () => container.querySelector('.taste-welcome');
    expect(welcome()?.textContent).toContain('NAMEJellybelly123');
    // Night falls by itself once the card has settled.
    await act(async () => {
      vi.advanceTimersByTime(2700);
    });
    expect(document.querySelector('.taste-dusk')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(welcome()).toBeNull();
    expect(container.querySelector('.taste-dawn')).not.toBeNull();
    vi.useRealTimers();
  });
});

describe('Taste profile with nothing sent yet', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let backend: ReturnType<typeof vi.fn>;
  let targets: { id: string; roleTitle: string }[];
  let documents: { id: string; [key: string]: unknown }[];
  let skills: string[];
  const created = new Date(2026, 0, 1).toISOString();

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
    targets = [];
    const target = (n: number, roleTitle: string) => ({
      id: id(n),
      profileId: id(1),
      roleTitle,
      targetLevel: null,
      sector: null,
      location: null,
      active: true,
      createdAt: created,
      updatedAt: created,
    });
    backend = vi.fn(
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
        if (action === 'profile.get')
          return ok({
            profile: {
              id: id(1),
              displayName: '',
              currentStage: null,
              currentRole: null,
              location: null,
              summary: null,
              createdAt: created,
              updatedAt: created,
            },
          });
        if (action === 'targets.list')
          return ok({
            items: targets.map((item) => ({
              ...target(0, item.roleTitle),
              id: item.id,
            })),
          });
        if (action === 'targets.create') {
          targets.push({ id: id(20), roleTitle: String(payload.roleTitle) });
          return ok({ item: target(20, String(payload.roleTitle)) });
        }
        if (action === 'targets.update') {
          const patch = payload.patch as { roleTitle: string };
          targets = targets.map((item) =>
            item.id === payload.id ? { ...item, ...patch } : item,
          );
          return ok({ item: target(0, patch.roleTitle) });
        }
        if (action === 'targets.delete') {
          targets = targets.filter((item) => item.id !== payload.id);
          return ok({ deleted: true });
        }
        // Kopi tailored My CV.pdf; Letter.docx was added by hand.
        if (action === 'cv.generatedIds') return ok([id(40)]);
        if (action === 'skills.list') return ok({ names: skills });
        if (action === 'skills.replace') {
          skills = payload.names as string[];
          return ok({ names: skills });
        }
        if (module === 'documents' && action === 'list')
          return ok({ items: documents });
        if (module === 'documents' && action === 'remove') {
          documents = documents.filter((doc) => doc.id !== payload.id);
          return ok({ removed: true });
        }
        if (module === 'documents' && action === 'open')
          return ok({ opened: true });
        if (module === 'applications' || action === 'list')
          return ok({ items: [], nextCursor: null });
        if (action === 'savedSearches.list')
          return ok({ items: [], nextCursor: null });
        return {
          ok: false,
          error: { code: 'NOT_FOUND', message: 'x', correlationId: id(99) },
        };
      },
    );
    skills = ['Figma', 'AI'];
    documents = [
      {
        id: id(40),
        category: 'cv',
        originalName: 'My CV.pdf',
        mediaType: 'application/pdf',
        sizeBytes: 2048,
        sha256: 'x',
        createdAt: created,
      },
      {
        id: id(41),
        category: 'cover_letter',
        originalName: 'Letter.docx',
        mediaType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        sizeBytes: 1024,
        sha256: 'y',
        createdAt: created,
      },
    ];
    vi.stubGlobal('career', { request: backend });
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('throws a little party after a day’s swiping', async () => {
    const { Profile } =
      await import('../src/renderer/presentation/taste/pages/profile/Profile');
    const finished = vi.fn();
    await act(async () =>
      root.render(<Profile celebrate onCelebrated={finished} />),
    );
    const party = container.querySelector<HTMLElement>('.taste-party')!;
    expect(party.textContent).toContain('Go touch grass');
    expect(party.querySelectorAll('.taste-party-letter svg')).toHaveLength(10);
    await act(async () => party.click());
    expect(finished).toHaveBeenCalled();
  });

  it('removes a skill with a crinkle and adds one by typing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { Profile } =
      await import('../src/renderer/presentation/taste/pages/profile/Profile');
    await act(async () => root.render(<Profile />));

    const quote = container.querySelector('.taste-garden-quote')!;
    const first = quote.textContent;
    await act(async () => (quote as HTMLButtonElement).click());
    expect(quote.textContent).not.toBe(first);

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Remove Figma"]')!
        .click(),
    );
    expect(
      container.querySelector('.taste-skills li[data-leaving]')?.textContent,
    ).toContain('FIGMA');
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(skills).toEqual(['AI']);

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Add a skill"]')!
        .click(),
    );
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="New skill"]',
    )!;
    await act(async () => {
      input.value = 'Motion design';
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    expect(skills).toEqual(['AI', 'Motion design']);
    vi.useRealTimers();
  });

  it('edits the roles you’re looking for: rename, bin, and search settings', async () => {
    targets = [
      { id: id(21), roleTitle: 'Product Designer' },
      { id: id(22), roleTitle: 'UX Designer' },
    ];
    const { Profile } =
      await import('../src/renderer/presentation/taste/pages/profile/Profile');
    await act(async () => root.render(<Profile />));
    const first = targets[0];
    const control = (name: string) =>
      container.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;

    await act(async () => control('Edit the roles you’re looking for').click());
    const box = container.querySelector<HTMLInputElement>(
      `input[aria-label="Rename ${first.roleTitle}"]`,
    )!;
    await act(async () => {
      box.value = 'Staff Product Designer';
      box.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(targets[0].roleTitle).toBe('Staff Product Designer');

    const count = targets.length;
    await act(async () => control(`Remove ${targets[1].roleTitle}`).click());
    expect(targets).toHaveLength(count - 1);

    await act(async () => control('Done editing').click());
    await act(async () =>
      control('Search settings: levels, places and more').click(),
    );
    expect(container.querySelector('.taste-find')).not.toBeNull();
  });

  it('opens your files as a little explorer: edit opens, delete asks first', async () => {
    const { Profile } =
      await import('../src/renderer/presentation/taste/pages/profile/Profile');
    await act(async () => root.render(<Profile />));
    expect(container.querySelector('.taste-stamps-controls')).toBeNull();

    await act(async () =>
      container.querySelector<HTMLButtonElement>('.taste-files')!.click(),
    );
    const explorer = container.querySelector('[role="dialog"]')!;
    expect(explorer.getAttribute('aria-label')).toBe('Your files');
    expect(explorer.textContent).toContain('My CV.pdf');
    expect(explorer.textContent).toContain('Letter.docx');
    // Only CVs Kopi tailored can be downloaded for now.
    expect(
      explorer.querySelector('[aria-label="Download My CV.pdf"]'),
    ).not.toBeNull();
    expect(
      explorer.querySelector('[aria-label="Download Letter.docx"]'),
    ).toBeNull();

    const button = (name: string) =>
      explorer.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
    // A PDF can only be viewed; a Word file can be edited.
    expect(button('Edit Letter.docx')).not.toBeNull();
    await act(async () => button('View My CV.pdf').click());
    await act(async () =>
      Array.from(explorer.querySelectorAll('button'))
        .find((b) => b.textContent?.includes('CVs'))!
        .click(),
    );
    expect(explorer.textContent).not.toContain('Letter.docx');

    await act(async () => button('Delete My CV.pdf').click());
    expect(explorer.textContent).toContain('Delete for good?');
    await act(async () =>
      Array.from(explorer.querySelectorAll('button'))
        .find((b) => b.textContent === 'Yes')!
        .click(),
    );
    const calls = backend.mock.calls.map(([input]) => [
      input.module,
      input.action,
    ]);
    expect(calls).toContainEqual(['documents', 'open']);
    expect(calls).toContainEqual(['documents', 'remove']);
    expect(explorer.textContent).toContain('Binned My CV.pdf');
    expect(explorer.querySelector('[aria-label="View My CV.pdf"]')).toBeNull();
  });

  it('shows an angry face, skulls on missed days, and adds a role inline', async () => {
    const { Profile } =
      await import('../src/renderer/presentation/taste/pages/profile/Profile');
    await act(async () => root.render(<Profile />));

    const angry = container.querySelector<HTMLButtonElement>('.taste-angry')!;
    expect(angry.getAttribute('aria-label')).toContain('Get applying!');
    await act(async () => {
      angry.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(angry.hasAttribute('data-hot')).toBe(true);
    expect(container.textContent).not.toContain('PLANT YOUR FIRST FLOWER');
    expect(container.textContent).toContain('NAMEYou');

    const today = new Date().getDate();
    expect(container.querySelectorAll('.taste-garden-skull')).toHaveLength(
      today - 1,
    );

    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === '+ ADD NEW')!
        .click(),
    );
    const input = container.querySelector<HTMLInputElement>(
      '.taste-targets-add input',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, 'UX researcher');
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    const actions = backend.mock.calls.map(([input]) => input.action);
    expect(actions).toContain('targets.create');
    expect(container.textContent).toContain('UX researcher');
    expect(container.textContent).toContain('Searching for roles…');
    expect(container.querySelector('[data-fresh]')?.textContent).toBe(
      'UX researcher',
    );
  });
});
