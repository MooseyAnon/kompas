import type { Application } from '../../../../shared/contracts/applications';

/** The monthly target on the timer when the person hasn't set one. */
export const DEFAULT_MONTHLY_GOAL = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** When an application went out: applied date, else when it was logged. */
export function sentAt(application: Application): Date {
  return new Date(application.appliedAt ?? application.createdAt);
}

export function newestFirst(applications: Application[]): Application[] {
  return [...applications].sort(
    (a, b) => sentAt(b).getTime() - sentAt(a).getTime(),
  );
}

function sameMonth(date: Date, now: Date): boolean {
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth()
  );
}

export function sentThisMonth(applications: Application[], now: Date) {
  return applications.filter((item) => sameMonth(sentAt(item), now)).length;
}

/**
 * Days since the profile was made: today's date minus the day you joined
 * (0 on that day). It counts calendar days, so it ticks over at midnight
 * rather than at the hour you joined.
 */
export function daysWithUs(createdAt: string, now: Date): number {
  const start = new Date(createdAt);
  if (Number.isNaN(start.getTime())) return 0;

  const midnight = (date: Date) =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.max(0, Math.round((midnight(now) - midnight(start)) / DAY_MS));
}

/**
 * Applications actually sent: not archived, and past just "saved" (a
 * role saved from the deck isn't an application yet).
 */
export function sentApplications(applications: Application[]): Application[] {
  return applications.filter(
    (item) =>
      !item.archivedAt &&
      (item.appliedAt !== null || item.currentStage?.stageKind !== 'saved'),
  );
}

/** "12.08.25", as on the ID card. */
export function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${two(
    date.getFullYear() % 100,
  )}`;
}

/** The stamp log's time: NOW, 12 MIN AGO, 3 H AGO, FRI 09:42, 12 SEP. */
export function stampTime(date: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'NOW';
  if (minutes < 60) return `${minutes} MIN AGO`;
  if (minutes < 60 * 6) return `${Math.floor(minutes / 60)} H AGO`;

  const two = (value: number) => String(value).padStart(2, '0');
  const clock = `${two(date.getHours())}:${two(date.getMinutes())}`;
  if (minutes < 60 * 24 * 6) {
    const day = date
      .toLocaleDateString('en-GB', { weekday: 'short' })
      .toUpperCase();
    return `${day} ${clock}`;
  }

  return date
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    .toUpperCase();
}

/** One square of the garden: a day of this month, or padding. */
export type GardenDay = { day: number; sent: number } | null;

/**
 * This month as Monday-first weeks. Each day carries how many applications
 * went out that day, so a flower can grow where there were any.
 */
export function gardenOf(applications: Application[], now: Date) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;

  const sent = new Map<number, number>();
  for (const item of applications) {
    const date = sentAt(item);
    if (sameMonth(date, now))
      sent.set(date.getDate(), (sent.get(date.getDate()) ?? 0) + 1);
  }

  const days: GardenDay[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1)
    days.push({ day, sent: sent.get(day) ?? 0 });
  while (days.length % 7) days.push(null);

  return {
    month: now.toLocaleDateString('en-GB', { month: 'long' }).toUpperCase(),
    days,
    activeDays: sent.size,
    today: now.getDate(),
  };
}

/** A line of encouragement for the garden card, from how it's going. */
export function gardenMood(activeDays: number): string {
  if (activeDays >= 5) return 'YOU’RE ON FIRE!';
  if (activeDays > 0) return 'KEEP IT GROWING';
  return 'PLANT YOUR FIRST FLOWER';
}

/** A small, stable hash of the profile id (FNV-1a). */
function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

const ID_COLOURS = [
  { frame: '#ff9aca', ink: '#ff3f52', face: '#ffcfe5', accent: '#d93477' },
  { frame: '#9fe07a', ink: '#2f9e44', face: '#e4f8d6', accent: '#2b7a2b' },
  { frame: '#8cc8ff', ink: '#0565f7', face: '#dcecff', accent: '#0a58c9' },
  { frame: '#c9b6ff', ink: '#7a4dff', face: '#efe8ff', accent: '#5b34c9' },
  { frame: '#ffe066', ink: '#ff8a00', face: '#fff6c9', accent: '#b35f00' },
] as const;

const ID_PATTERNS = [
  'checks',
  'dots',
  'squiggles',
  'shapes',
  'stripes',
] as const;

/**
 * Each person's own ID card: a colour and a frame pattern picked from
 * their profile id, so it's always the same for them, plus their member
 * number on this Kompas.
 */
export function idCardLook(profileId: string) {
  const hash = hashOf(profileId);
  const colour = ID_COLOURS[hash % ID_COLOURS.length];
  const pattern =
    ID_PATTERNS[Math.floor(hash / ID_COLOURS.length) % ID_PATTERNS.length];
  const member = String((hash % 99_999) + 1).padStart(5, '0');
  return { colour, pattern, member };
}
