// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '../src/shared/contracts/applications';
import { TasteShell } from '../src/renderer/presentation/taste/TasteShell';
import { salaryTag } from '../src/renderer/presentation/taste/discovery/roleCard';
import {
  daysWithUs,
  gardenMood,
  gardenOf,
  sentThisMonth,
  shortDate,
  stampTime,
} from '../src/renderer/presentation/taste/profile/profileStats';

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
    expect(daysWithUs(new Date(2026, 11, 1).toISOString(), now)).toBe(16);
    expect(stampTime(new Date(2026, 11, 16, 15, 0), now)).toBe('NOW');
    expect(stampTime(new Date(2026, 11, 16, 14, 48), now)).toBe('12 MIN AGO');
    expect(stampTime(new Date(2026, 11, 16, 12, 0), now)).toBe('3 H AGO');
    expect(stampTime(new Date(2026, 11, 11, 9, 42), now)).toBe('FRI 09:42');
    expect(stampTime(new Date(2026, 10, 2), now)).toBe('2 NOV');
  });

  it('keeps salary tags to the figures', () => {
    expect(salaryTag('£47,000 – £55,000 annual salary')).toBe(
      '£47,000 – £55,000',
    );
    expect(salaryTag('Going rate £39,388 a year')).toBe('£39,388');
    expect(salaryTag('£26k')).toBe('£26k');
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

  it('opens Profile with red, comes back with yellow and home with green', async () => {
    await act(async () => root.render(<TasteShell />));
    const back = () =>
      container.querySelector<HTMLButtonElement>('.taste-nav-back')!;
    expect(back().disabled).toBe(true);

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Profile"]')!
        .click(),
    );
    const text = container.textContent ?? '';
    expect(text).toContain('JELLYBELLY123');
    expect(text).toContain('Junior Product designer');
    expect(text).toContain('42Days with us');
    expect(text).toContain('Applied2Roles');
    expect(text).toContain('PROTOTYPING');
    expect(text).toContain('Plaid');
    expect(text).toContain('0 files');
    expect(back().disabled).toBe(false);

    await act(async () => back().click());
    expect(container.textContent).not.toContain('JELLYBELLY123');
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
    expect(container.textContent).not.toContain('JELLYBELLY123');
    expect(back().disabled).toBe(true);
  });
});
