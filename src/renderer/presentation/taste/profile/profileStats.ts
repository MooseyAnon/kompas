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

/** Whole days since the profile was made, counting the first day as 1. */
export function daysWithUs(createdAt: string, now: Date): number {
  const start = new Date(createdAt);
  if (Number.isNaN(start.getTime())) return 1;

  return Math.max(
    1,
    Math.floor((now.getTime() - start.getTime()) / DAY_MS) + 1,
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
