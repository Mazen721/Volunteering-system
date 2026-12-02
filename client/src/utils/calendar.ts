import type { Opportunity, StudentApplication } from '../types';
import { getCairoDay, type CairoDay } from './reportPeriodPresets';

/**
 * Calendar («التقويم») helpers: Africa/Cairo day bucketing, Saturday-first
 * month-grid construction, chip-state classification and the student scope
 * rule. All day math runs on plain year/month/day parts (via Intl for the
 * Cairo day of an instant), never on local-time Date arithmetic, so the
 * viewer's timezone and DST can never shift an opportunity into the wrong
 * cell — the same convention as utils/reportPeriodPresets.ts.
 */

/** A Cairo calendar day as a sortable `YYYY-MM-DD` key. */
export type CairoDayKey = string;

function toKey({ year, month, day }: CairoDay): CairoDayKey {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

function parseKey(key: CairoDayKey): CairoDay {
  const [year, month, day] = key.split('-').map(Number);
  return { year, month, day };
}

function addDays(day: CairoDay, delta: number): CairoDay {
  const shifted = new Date(Date.UTC(day.year, day.month - 1, day.day) + delta * 86_400_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** The Cairo day key containing the given instant (ISO string or Date). */
export function cairoDayKeyOf(dateInput: string | Date): CairoDayKey {
  return toKey(getCairoDay(new Date(dateInput)));
}

/** The Cairo day key of "today" for the given instant (defaults to now). */
export function cairoTodayKey(now: Date = new Date()): CairoDayKey {
  return toKey(getCairoDay(now));
}

/** Shifts a (year, month) pair by whole months. */
export function shiftMonth(
  year: number,
  month: number,
  delta: number
): { year: number; month: number } {
  const total = year * 12 + (month - 1) + delta;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

export interface CalendarCell {
  key: CairoDayKey;
  day: CairoDay;
  /** False for the leading/trailing days borrowed from adjacent months. */
  inMonth: boolean;
  /** Column in the Saturday-first grid: 0 = Saturday … 6 = Friday. */
  weekday: number;
}

/**
 * The 42 cells (6 weeks × 7 days) of a month view, Saturday-first. The grid
 * always starts on the Saturday on or before the 1st of the month, so the
 * weekday band (السبت → الجمعة) lines up with the columns in RTL.
 */
export function buildMonthGrid(year: number, month: number): CalendarCell[] {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0 = Sunday … 6 = Saturday
  const leading = (firstDow + 1) % 7; // Saturday-first column of the 1st
  const start = addDays({ year, month, day: 1 }, -leading);
  return Array.from({ length: 42 }, (_, index) => {
    const day = addDays(start, index);
    return {
      key: toKey(day),
      day,
      inMonth: day.year === year && day.month === month,
      weekday: index % 7,
    };
  });
}

// ── Chip states ─────────────────────────────────────────────────────────────

export type CalendarChipState = 'live' | 'upcoming' | 'draft' | 'ended';

/**
 * The calendar colour language: a draft (staff only) is dashed amber, a
 * live-now opportunity is rose, an ended/completed/cancelled one is slate,
 * everything else is an upcoming navy/gold commitment. The lifecycle itself
 * still comes from the server-computed `phase`, never recalculated here.
 */
export function calendarChipState(
  opportunity: Pick<Opportunity, 'status' | 'phase'>
): CalendarChipState {
  if (opportunity.status === 'draft') {
    return 'draft';
  }
  if (
    opportunity.status === 'cancelled' ||
    opportunity.status === 'completed' ||
    opportunity.phase === 'ended'
  ) {
    return 'ended';
  }
  if (opportunity.phase === 'in_progress') {
    return 'live';
  }
  return 'upcoming';
}

// ── Bucketing ───────────────────────────────────────────────────────────────

export interface CalendarEntry {
  opportunity: Opportunity;
  state: CalendarChipState;
}

/**
 * Groups opportunities by their Cairo START day (a multi-day opportunity
 * appears on its start day only; the day panel notes its end date). Entries
 * inside a day are ordered by start time.
 */
export function bucketOpportunitiesByDay(
  opportunities: readonly Opportunity[]
): Map<CairoDayKey, CalendarEntry[]> {
  const buckets = new Map<CairoDayKey, CalendarEntry[]>();
  for (const opportunity of opportunities) {
    const key = cairoDayKeyOf(opportunity.startAt);
    const entry: CalendarEntry = { opportunity, state: calendarChipState(opportunity) };
    const list = buckets.get(key);
    if (list) {
      list.push(entry);
    } else {
      buckets.set(key, [entry]);
    }
  }
  for (const list of buckets.values()) {
    list.sort(
      (a, b) =>
        new Date(a.opportunity.startAt).getTime() - new Date(b.opportunity.startAt).getTime()
    );
  }
  return buckets;
}

/** How many name chips a desktop cell shows before the «+N أخرى» overflow. */
export const CALENDAR_MAX_CHIPS = 3;

/** How many state dots a mobile cell shows before the «+N» overflow. */
export const CALENDAR_MAX_DOTS = 4;

export function visibleDayEntries<T>(
  entries: readonly T[],
  max: number
): { visible: T[]; overflow: number } {
  return {
    visible: entries.slice(0, max),
    overflow: Math.max(0, entries.length - max),
  };
}

// ── Scopes ──────────────────────────────────────────────────────────────────

/**
 * The student calendar shows confirmed commitments only: the opportunities
 * behind his ACCEPTED applications. Pending/waitlisted/rejected applications
 * never reach the calendar (owner-approved design).
 */
export function acceptedStudentOpportunities(
  applications: readonly StudentApplication[]
): Opportunity[] {
  return applications
    .filter((application) => application.status === 'accepted')
    .map((application) => application.opportunity);
}

// ── Cairo-pinned Arabic formatting ──────────────────────────────────────────

function cairoNoonOf(key: CairoDayKey): Date {
  const { year, month, day } = parseKey(key);
  // Noon UTC is 14:00 in Cairo — safely inside the intended Cairo day.
  return new Date(Date.UTC(year, month - 1, day, 12));
}

/** «ديسمبر ٢٠٢٦» — the month title above the grid. */
export function formatMonthTitleAr(year: number, month: number): string {
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, 15, 12)));
}

/** «الخميس ٣ ديسمبر ٢٠٢٦» — the selected-day panel heading. */
export function formatDayHeadingAr(key: CairoDayKey): string {
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(cairoNoonOf(key));
}

/** «١٦ ديسمبر ٢٠٢٦» in Africa/Cairo — used for the «حتى …» multi-day hint. */
export function formatCairoDateAr(dateInput: string | Date): string {
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(dateInput));
}

/** Whether the opportunity ends on a later Cairo day than it starts. */
export function isMultiDayOpportunity(
  opportunity: Pick<Opportunity, 'startAt' | 'endAt'>
): boolean {
  return cairoDayKeyOf(opportunity.endAt) > cairoDayKeyOf(opportunity.startAt);
}
