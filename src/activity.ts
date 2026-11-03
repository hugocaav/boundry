import { CATEGORIES } from './profile';

// Counts only: event names, category names and local dates. Never text, sites or values.
export const EVENTS = ['blocked', 'warned', 'redacted', 'sentAnyway', 'fileBlocked'] as const;
export type ActivityEvent = (typeof EVENTS)[number];
export type Day = { events: Record<string, number>; categories: Record<string, number> };
export type Activity = Record<string, Day>;
const KEEP_DAYS = 30;

export const dayKey = (date: Date) => date.toLocaleDateString('en-CA'); // YYYY-MM-DD, local time

export function isActivityMessage(
  m: unknown,
): m is { type: 'boundry-activity'; event: ActivityEvent; categories: string[] } {
  if (!m || typeof m !== 'object') return false;
  const v = m as Record<string, unknown>;
  return (
    v.type === 'boundry-activity' &&
    EVENTS.includes(v.event as ActivityEvent) &&
    Array.isArray(v.categories) &&
    v.categories.length <= CATEGORIES.length &&
    v.categories.every((c) => CATEGORIES.includes(c as (typeof CATEGORIES)[number]))
  );
}

export function addActivity(
  activity: unknown,
  event: ActivityEvent,
  categories: string[],
  now = new Date(),
): Activity {
  const cutoff = dayKey(new Date(now.getTime() - KEEP_DAYS * 86_400_000));
  const next: Activity = {};
  if (activity && typeof activity === 'object')
    for (const [day, value] of Object.entries(activity as Activity))
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day > cutoff && value && typeof value === 'object')
        next[day] = { events: { ...value.events }, categories: { ...value.categories } };
  const today = (next[dayKey(now)] ??= { events: {}, categories: {} });
  today.events[event] = (today.events[event] ?? 0) + 1;
  for (const c of new Set(categories)) today.categories[c] = (today.categories[c] ?? 0) + 1;
  return next;
}

export function summarize(activity: unknown, days = 7, now = new Date()) {
  const from = dayKey(new Date(now.getTime() - (days - 1) * 86_400_000));
  const events: Record<ActivityEvent, number> = {
    blocked: 0,
    warned: 0,
    redacted: 0,
    sentAnyway: 0,
    fileBlocked: 0,
  };
  if (activity && typeof activity === 'object')
    for (const [day, value] of Object.entries(activity as Activity))
      if (day >= from) for (const e of EVENTS) events[e] += Number(value?.events?.[e]) || 0;
  return events;
}
