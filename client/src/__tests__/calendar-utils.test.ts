import { describe, expect, it } from 'vitest';
import { FACULTIES } from '../constants/enums';
import type { Opportunity, StudentApplication } from '../types';
import {
  acceptedStudentOpportunities,
  bucketOpportunitiesByDay,
  buildMonthGrid,
  cairoDayKeyOf,
  calendarChipState,
  isMultiDayOpportunity,
  shiftMonth,
  visibleDayEntries,
} from '../utils/calendar';

const FACULTY_A = FACULTIES[0];

function buildOpportunity(overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    _id: 'op-1',
    title: 'قافلة طبية مجتمعية',
    description: 'وصف تفصيلي لفرصة تطوعية',
    requirements: '',
    fields: ['medical'],
    activityType: 'قافلة',
    location: { name: 'مركز خدمة المجتمع', address: 'جامعة المنصورة الأهلية' },
    startAt: '2026-12-10T07:00:00.000Z',
    endAt: '2026-12-10T09:00:00.000Z',
    registrationDeadline: '2026-12-08T07:00:00.000Z',
    hours: 2,
    contactName: 'د. مسؤول الفرصة',
    contactPhone: '01000000000',
    contactEmail: 'opportunity@mnu.edu.eg',
    faculty: FACULTY_A,
    slots: { student: 25, academic: 0, admin: 0 },
    acceptedCounts: { student: 1, academic: 0, admin: 0 },
    approvalMode: 'manual',
    status: 'published',
    createdBy: 'admin-user',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    phase: 'upcoming',
    checkInOpen: false,
    remainingSlots: { student: 24, academic: 0, admin: 0 },
    ...overrides,
  };
}

describe('calendar utils — Cairo day bucketing', () => {
  it('buckets an instant by its Africa/Cairo calendar day', () => {
    // 07:00 UTC = 09:00 Cairo (UTC+2 in December) — same day.
    expect(cairoDayKeyOf('2026-12-10T07:00:00.000Z')).toBe('2026-12-10');
    // 21:59 UTC = 23:59 Cairo — still the same Cairo day.
    expect(cairoDayKeyOf('2026-12-10T21:59:00.000Z')).toBe('2026-12-10');
  });

  it('moves a crosses-midnight instant to the next Cairo day', () => {
    // 22:30 UTC = 00:30 Cairo the NEXT day.
    expect(cairoDayKeyOf('2026-12-10T22:30:00.000Z')).toBe('2026-12-11');
    const buckets = bucketOpportunitiesByDay([
      buildOpportunity({
        _id: 'op-night',
        startAt: '2026-12-10T22:30:00.000Z',
        endAt: '2026-12-11T01:00:00.000Z',
      }),
    ]);
    expect(buckets.has('2026-12-10')).toBe(false);
    expect(buckets.get('2026-12-11')?.map((entry) => entry.opportunity._id)).toEqual(['op-night']);
  });

  it('places a multi-day opportunity on its Cairo start day only, ordered by start time', () => {
    const buckets = bucketOpportunitiesByDay([
      buildOpportunity({
        _id: 'op-late',
        startAt: '2026-12-10T10:00:00.000Z',
        endAt: '2026-12-10T12:00:00.000Z',
      }),
      buildOpportunity({
        _id: 'op-multi',
        startAt: '2026-12-10T07:00:00.000Z',
        endAt: '2026-12-12T09:00:00.000Z',
      }),
    ]);
    expect(buckets.get('2026-12-10')?.map((entry) => entry.opportunity._id)).toEqual([
      'op-multi',
      'op-late',
    ]);
    expect(buckets.has('2026-12-11')).toBe(false);
    expect(buckets.has('2026-12-12')).toBe(false);
  });

  it('detects multi-day opportunities by Cairo days, not UTC days', () => {
    // Starts 23:53 Cairo Dec 15, ends 02:53 Cairo Dec 16 — one UTC day, two Cairo days.
    expect(
      isMultiDayOpportunity({
        startAt: '2026-12-15T21:53:00.000Z',
        endAt: '2026-12-16T00:53:00.000Z',
      })
    ).toBe(true);
    expect(
      isMultiDayOpportunity({
        startAt: '2026-12-15T07:00:00.000Z',
        endAt: '2026-12-15T09:00:00.000Z',
      })
    ).toBe(false);
  });
});

describe('calendar utils — month grid construction (Saturday-first)', () => {
  it('builds December 2026 starting on Saturday 28 November', () => {
    const cells = buildMonthGrid(2026, 12);
    expect(cells).toHaveLength(42);
    // 1 Dec 2026 is a Tuesday → column 3 (Sat=0, Sun=1, Mon=2, Tue=3).
    expect(cells[0]).toMatchObject({ key: '2026-11-28', inMonth: false, weekday: 0 });
    expect(cells[3]).toMatchObject({ key: '2026-12-01', inMonth: true, weekday: 3 });
    expect(cells[41]).toMatchObject({ key: '2027-01-08', inMonth: false, weekday: 6 });
    expect(cells.filter((cell) => cell.inMonth)).toHaveLength(31);
  });

  it('starts on the 1st itself when the month opens on a Saturday', () => {
    // 1 Aug 2026 is a Saturday.
    const cells = buildMonthGrid(2026, 8);
    expect(cells[0]).toMatchObject({ key: '2026-08-01', inMonth: true, weekday: 0 });
    expect(cells.filter((cell) => cell.inMonth)).toHaveLength(31);
  });

  it('shifts months across the year boundary', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2027, 1, -1)).toEqual({ year: 2026, month: 12 });
    expect(shiftMonth(2026, 6, -6)).toEqual({ year: 2025, month: 12 });
  });
});

describe('calendar utils — chip state + overflow', () => {
  it('classifies chip states from status + phase', () => {
    expect(calendarChipState({ status: 'draft', phase: 'upcoming' })).toBe('draft');
    expect(calendarChipState({ status: 'published', phase: 'in_progress' })).toBe('live');
    expect(calendarChipState({ status: 'published', phase: 'ended' })).toBe('ended');
    expect(calendarChipState({ status: 'completed', phase: 'ended' })).toBe('ended');
    expect(calendarChipState({ status: 'cancelled', phase: 'upcoming' })).toBe('ended');
    expect(calendarChipState({ status: 'published', phase: 'upcoming' })).toBe('upcoming');
    expect(calendarChipState({ status: 'published', phase: 'registration_closed' })).toBe(
      'upcoming'
    );
  });

  it('caps visible entries and reports the overflow count', () => {
    const entries = [1, 2, 3, 4, 5];
    expect(visibleDayEntries(entries, 3)).toEqual({ visible: [1, 2, 3], overflow: 2 });
    expect(visibleDayEntries(entries, 4)).toEqual({ visible: [1, 2, 3, 4], overflow: 1 });
    expect(visibleDayEntries([1, 2], 3)).toEqual({ visible: [1, 2], overflow: 0 });
    expect(visibleDayEntries([], 3)).toEqual({ visible: [], overflow: 0 });
  });
});

describe('calendar utils — student scope', () => {
  function buildApplication(
    status: StudentApplication['status'],
    opportunity: Opportunity
  ): StudentApplication {
    return {
      _id: `app-${opportunity._id}`,
      opportunity,
      volunteer: 'volunteer-1',
      user: 'student-user',
      faculty: FACULTY_A,
      category: 'student',
      status,
      note: '',
      decidedBy: null,
      decidedAt: null,
      attended: false,
      checkedInAt: null,
      hoursGranted: 0,
      appliedAt: '2026-11-10T08:00:00.000Z',
      createdAt: '2026-11-10T08:00:00.000Z',
      updatedAt: '2026-11-10T08:00:00.000Z',
    };
  }

  it('keeps only the opportunities behind accepted applications', () => {
    const accepted = buildOpportunity({ _id: 'op-accepted' });
    const result = acceptedStudentOpportunities([
      buildApplication('accepted', accepted),
      buildApplication('pending', buildOpportunity({ _id: 'op-pending' })),
      buildApplication('waitlisted', buildOpportunity({ _id: 'op-waitlisted' })),
      buildApplication('rejected', buildOpportunity({ _id: 'op-rejected' })),
      buildApplication('cancelled', buildOpportunity({ _id: 'op-cancelled' })),
    ]);
    expect(result.map((opportunity) => opportunity._id)).toEqual(['op-accepted']);
  });
});
