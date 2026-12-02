import { describe, expect, it } from 'vitest';
import { AR } from '../constants/ar';
import { FACULTIES } from '../constants/enums';
import type { Opportunity } from '../types';
import { formatNumber } from '../utils/format';
import {
  formatRemainingSeats,
  getOpportunityStateLine,
  isArchivedOpportunity,
  newestCurrentOpportunityId,
  opportunityTotals,
  selectManageOpportunities,
  sortManageOpportunities,
} from '../utils/opportunityStateLine';

const FACULTY_A = FACULTIES[0];

function buildOpportunity(overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    _id: 'op-1',
    title: 'قافلة طبية مجتمعية',
    description: 'وصف تفصيلي لفرصة تطوعية تخدم المجتمع المحيط بالجامعة',
    requirements: '',
    fields: ['medical'],
    activityType: 'قافلة',
    location: { name: 'مركز خدمة المجتمع', address: 'جامعة المنصورة الأهلية' },
    startAt: '2027-01-10T07:00:00.000Z',
    endAt: '2027-01-10T09:00:00.000Z',
    registrationDeadline: '2027-01-08T07:00:00.000Z',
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

describe('opportunityTotals', () => {
  it('sums accepted and slots across all categories and clamps remaining at zero', () => {
    const opportunity = buildOpportunity({
      slots: { student: 10, academic: 5, admin: 2 },
      acceptedCounts: { student: 4, academic: 5, admin: 3 },
    });
    expect(opportunityTotals(opportunity)).toEqual({ accepted: 12, total: 17, remaining: 5 });

    const overAccepted = buildOpportunity({
      slots: { student: 1, academic: 0, admin: 0 },
      acceptedCounts: { student: 3, academic: 0, admin: 0 },
    });
    expect(opportunityTotals(overAccepted).remaining).toBe(0);
  });
});

describe('formatRemainingSeats (Arabic pluralization)', () => {
  it('uses مقعد واحد for one seat and مقعدان for two', () => {
    expect(formatRemainingSeats(1)).toBe(AR.opportunities.remainingOne);
    expect(formatRemainingSeats(2)).toBe(AR.opportunities.remainingTwo);
  });

  it('uses مقاعد for 3–10 and مقعداً from 11 up', () => {
    expect(formatRemainingSeats(5)).toBe(
      AR.opportunities.remainingFew.replace('{count}', formatNumber(5))
    );
    expect(formatRemainingSeats(10)).toBe(
      AR.opportunities.remainingFew.replace('{count}', formatNumber(10))
    );
    expect(formatRemainingSeats(24)).toBe(
      AR.opportunities.remainingMany.replace('{count}', formatNumber(24))
    );
  });
});

describe('getOpportunityStateLine', () => {
  it('open registration: accepted/total plus remaining seats, deadline shown', () => {
    const state = getOpportunityStateLine(buildOpportunity());
    expect(state.kind).toBe('open');
    expect(state.isArchived).toBe(false);
    expect(state.isLive).toBe(false);
    expect(state.showDeadline).toBe(true);
    expect(state.text).toBe(
      `${AR.opportunities.acceptedLine
        .replace('{accepted}', formatNumber(1))
        .replace('{total}', formatNumber(25))} • ${formatRemainingSeats(24)}`
    );
  });

  it('full: «اكتمل العدد» replaces the seats line and hides the deadline', () => {
    const state = getOpportunityStateLine(
      buildOpportunity({
        acceptedCounts: { student: 25, academic: 0, admin: 0 },
        remainingSlots: { student: 0, academic: 0, admin: 0 },
      })
    );
    expect(state.kind).toBe('full');
    expect(state.text).toBe(AR.studentPortal.board.fullBadge);
    expect(state.text).not.toContain('متبقّي');
    expect(state.showDeadline).toBe(false);
  });

  it('registration closed: «انتهى التسجيل» plus final accepted numbers, no deadline', () => {
    const state = getOpportunityStateLine(
      buildOpportunity({ phase: 'registration_closed' })
    );
    expect(state.kind).toBe('registration_closed');
    expect(state.text).toContain(AR.opportunities.registrationClosedLabel);
    expect(state.text).toContain(formatNumber(25));
    expect(state.showDeadline).toBe(false);
    expect(state.isArchived).toBe(false);
  });

  it('live now: accepted/total only — no remaining-seats wording', () => {
    const state = getOpportunityStateLine(buildOpportunity({ phase: 'in_progress' }));
    expect(state.kind).toBe('live');
    expect(state.isLive).toBe(true);
    expect(state.text).not.toContain('متبقّي');
    expect(state.showDeadline).toBe(false);
  });

  it('draft: factual accepted/total, no seats marketing, no deadline', () => {
    const state = getOpportunityStateLine(
      buildOpportunity({
        status: 'draft',
        acceptedCounts: { student: 0, academic: 0, admin: 0 },
      })
    );
    expect(state.kind).toBe('draft');
    expect(state.text).not.toContain('متبقّي');
    expect(state.showDeadline).toBe(false);
    expect(state.isArchived).toBe(false);
  });

  it('ENDED (published, past end): final numbers only — never «متبقّي» (owner correction)', () => {
    // The owner's exact example: an archived card must not say
    // «متبقّي 24 مقعداً» even though 24 seats were never filled.
    const state = getOpportunityStateLine(buildOpportunity({ phase: 'ended' }));
    expect(state.kind).toBe('ended');
    expect(state.isArchived).toBe(true);
    expect(state.text).toBe(
      AR.opportunities.acceptedLine
        .replace('{accepted}', formatNumber(1))
        .replace('{total}', formatNumber(25))
    );
    expect(state.text).not.toContain('متبقّي');
    expect(state.showDeadline).toBe(false);
  });

  it('completed: archived with final numbers only', () => {
    const state = getOpportunityStateLine(
      buildOpportunity({ status: 'completed', phase: 'ended' })
    );
    expect(state.kind).toBe('completed');
    expect(state.isArchived).toBe(true);
    expect(state.text).not.toContain('متبقّي');
    expect(state.showDeadline).toBe(false);
  });

  it('cancelled: archived, marked by kind, final numbers only', () => {
    const state = getOpportunityStateLine(
      buildOpportunity({ status: 'cancelled', phase: 'upcoming' })
    );
    expect(state.kind).toBe('cancelled');
    expect(state.isArchived).toBe(true);
    expect(state.text).not.toContain('متبقّي');
    expect(state.showDeadline).toBe(false);
  });
});

describe('isArchivedOpportunity', () => {
  it('archives completed, cancelled, and ended-phase opportunities only', () => {
    expect(isArchivedOpportunity(buildOpportunity({ status: 'completed', phase: 'ended' }))).toBe(
      true
    );
    expect(isArchivedOpportunity(buildOpportunity({ status: 'cancelled' }))).toBe(true);
    expect(isArchivedOpportunity(buildOpportunity({ phase: 'ended' }))).toBe(true);
    expect(isArchivedOpportunity(buildOpportunity())).toBe(false);
    expect(isArchivedOpportunity(buildOpportunity({ status: 'draft' }))).toBe(false);
    expect(isArchivedOpportunity(buildOpportunity({ phase: 'in_progress' }))).toBe(false);
  });
});

describe('sortManageOpportunities', () => {
  const older = buildOpportunity({
    _id: 'older',
    createdAt: '2026-10-01T00:00:00.000Z',
    startAt: '2027-03-01T07:00:00.000Z',
  });
  const middle = buildOpportunity({
    _id: 'middle',
    createdAt: '2026-11-01T00:00:00.000Z',
    startAt: '2027-01-01T07:00:00.000Z',
  });
  const newer = buildOpportunity({
    _id: 'newer',
    createdAt: '2026-12-01T00:00:00.000Z',
    startAt: '2027-02-01T07:00:00.000Z',
  });
  const list = [middle, newer, older];
  const ids = (items: Opportunity[]) => items.map((item) => item._id);

  it('newest = createdAt descending, oldest = ascending', () => {
    expect(ids(sortManageOpportunities(list, 'newest'))).toEqual(['newer', 'middle', 'older']);
    expect(ids(sortManageOpportunities(list, 'oldest'))).toEqual(['older', 'middle', 'newer']);
  });

  it('soonest = startAt ascending, farthest = descending', () => {
    expect(ids(sortManageOpportunities(list, 'soonest'))).toEqual(['middle', 'newer', 'older']);
    expect(ids(sortManageOpportunities(list, 'farthest'))).toEqual(['older', 'newer', 'middle']);
  });

  it('does not mutate the input list', () => {
    const before = ids(list);
    sortManageOpportunities(list, 'oldest');
    expect(ids(list)).toEqual(before);
  });
});

describe('selectManageOpportunities (tab + search + sort composition)', () => {
  const currentOld = buildOpportunity({
    _id: 'cur-old',
    title: 'حملة التبرع بالدم',
    createdAt: '2026-10-05T00:00:00.000Z',
    startAt: '2027-02-01T07:00:00.000Z',
  });
  const currentNew = buildOpportunity({
    _id: 'cur-new',
    title: 'قافلة طبية',
    createdAt: '2026-12-05T00:00:00.000Z',
    startAt: '2027-01-01T07:00:00.000Z',
  });
  const archived = buildOpportunity({
    _id: 'arch-1',
    title: 'حملة التبرع الشتوية',
    status: 'completed',
    phase: 'ended',
    createdAt: '2026-11-05T00:00:00.000Z',
  });
  const all = [currentOld, archived, currentNew];
  const ids = (items: Opportunity[]) => items.map((item) => item._id);

  it('splits current vs archive by state', () => {
    expect(
      ids(selectManageOpportunities(all, { tab: 'current', search: '', sort: 'newest' }))
    ).toEqual(['cur-new', 'cur-old']);
    expect(
      ids(selectManageOpportunities(all, { tab: 'archive', search: '', sort: 'newest' }))
    ).toEqual(['arch-1']);
  });

  it('search narrows within the active tab only (title match, Arabic)', () => {
    expect(
      ids(selectManageOpportunities(all, { tab: 'current', search: 'التبرع', sort: 'newest' }))
    ).toEqual(['cur-old']);
    expect(
      ids(selectManageOpportunities(all, { tab: 'archive', search: 'التبرع', sort: 'newest' }))
    ).toEqual(['arch-1']);
  });

  it('search also matches the location name', () => {
    const byLocation = buildOpportunity({
      _id: 'loc-1',
      title: 'نشاط بلا كلمات مشتركة',
      location: { name: 'مستشفى الجامعة', address: 'عنوان آخر' },
    });
    expect(
      ids(
        selectManageOpportunities([byLocation], {
          tab: 'current',
          search: 'مستشفى',
          sort: 'newest',
        })
      )
    ).toEqual(['loc-1']);
  });

  it('sort composes with tab and search', () => {
    expect(
      ids(selectManageOpportunities(all, { tab: 'current', search: '', sort: 'oldest' }))
    ).toEqual(['cur-old', 'cur-new']);
    expect(
      ids(selectManageOpportunities(all, { tab: 'current', search: '', sort: 'soonest' }))
    ).toEqual(['cur-new', 'cur-old']);
  });
});

describe('newestCurrentOpportunityId', () => {
  it('returns the newest-created non-archived opportunity, ignoring archived ones', () => {
    const list = [
      buildOpportunity({ _id: 'a', createdAt: '2026-10-01T00:00:00.000Z' }),
      buildOpportunity({
        _id: 'arch-newer',
        status: 'completed',
        phase: 'ended',
        createdAt: '2026-12-20T00:00:00.000Z',
      }),
      buildOpportunity({ _id: 'b', createdAt: '2026-11-15T00:00:00.000Z' }),
    ];
    expect(newestCurrentOpportunityId(list)).toBe('b');
  });

  it('returns null when there is no current opportunity', () => {
    expect(newestCurrentOpportunityId([])).toBeNull();
    expect(
      newestCurrentOpportunityId([
        buildOpportunity({ status: 'cancelled', phase: 'ended' }),
      ])
    ).toBeNull();
  });
});
