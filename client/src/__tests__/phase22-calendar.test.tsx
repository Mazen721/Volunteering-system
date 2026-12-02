import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import App from '../App';
import { setStoredToken } from '../api/client';
import { AR } from '../constants/ar';
import { FACULTIES } from '../constants/enums';
import type { AuthUser, Opportunity, StudentApplication } from '../types';
import { formatMonthTitleAr, shiftMonth } from '../utils/calendar';
import { getCairoDay } from '../utils/reportPeriodPresets';

const API_BASE = 'http://localhost:5000/api';
const FACULTY_A = FACULTIES[0];

function buildUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'admin-user',
    email: 'admin@mnu.edu.eg',
    fullName: 'مسؤول النظام',
    role: 'admin',
    status: 'active',
    faculty: null,
    volunteer: null,
    interests: [],
    registration: null,
    rejectionReason: null,
    lastLoginAt: null,
    photoUrl: null,
    avatarSrc: null,
    avatarThumbSrc: null,
    hasPhoto: false,
    photoVersion: 0,
    photoRemovedNoticeAt: null,
    ...overrides,
  };
}

function buildStudentUser(): AuthUser {
  return buildUser({
    id: 'student-user',
    email: 'student@mnu.edu.eg',
    fullName: 'طالب متطوع',
    role: 'student',
    faculty: FACULTY_A,
    volunteer: 'volunteer-1',
    interests: ['medical'],
    registration: {
      volunteerId: '20260001',
      category: 'student',
      faculty: FACULTY_A,
      facultyMismatch: false,
    },
  });
}

/** An ISO instant at 08:00 UTC (10:00 Cairo) on the given day of the CURRENT Cairo month. */
function currentMonthIso(dayOfMonth: number): string {
  const today = getCairoDay(new Date());
  return new Date(Date.UTC(today.year, today.month - 1, dayOfMonth, 8)).toISOString();
}

function currentMonthKey(dayOfMonth: number): string {
  const today = getCairoDay(new Date());
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${today.year}-${pad(today.month)}-${pad(dayOfMonth)}`;
}

function buildOpportunity(overrides: Partial<Opportunity> = {}): Opportunity {
  const startAt = currentMonthIso(10);
  return {
    _id: 'op-1',
    title: 'قافلة طبية مجتمعية',
    description: 'وصف تفصيلي لفرصة تطوعية تخدم المجتمع المحيط بالجامعة',
    requirements: '',
    fields: ['medical'],
    activityType: 'قافلة',
    location: { name: 'مركز خدمة المجتمع', address: 'جامعة المنصورة الأهلية' },
    startAt,
    endAt: currentMonthIso(10).replace('T08', 'T10'),
    registrationDeadline: currentMonthIso(8),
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

let activeUser: AuthUser | null = null;
let opportunitiesList: Opportunity[] = [];
let studentApplications: StudentApplication[] = [];

const mswServer = setupServer(
  http.get(`${API_BASE}/registrations`, () => {
    return HttpResponse.json({ registrations: [], total: 0 });
  }),
  http.get(`${API_BASE}/notifications`, () => {
    return HttpResponse.json({ notifications: [] });
  }),
  http.get(`${API_BASE}/auth/me`, () => {
    if (!activeUser) {
      return HttpResponse.json({ message: 'جلسة الدخول غير صالحة أو منتهية' }, { status: 401 });
    }
    return HttpResponse.json({ user: activeUser });
  }),
  http.get(`${API_BASE}/opportunities`, () => {
    return HttpResponse.json({ opportunities: opportunitiesList });
  }),
  http.get(`${API_BASE}/applications/me`, () => {
    return HttpResponse.json({ applications: studentApplications });
  })
);

function renderAppAt(route: string, user: AuthUser) {
  activeUser = user;
  setStoredToken('phase22-token');
  window.history.pushState({}, '', route);
  return render(<App />);
}

beforeAll(() => {
  mswServer.listen({ onUnhandledFrame: 'error' });
});

afterEach(() => {
  mswServer.resetHandlers();
  localStorage.clear();
  activeUser = null;
  opportunitiesList = [];
  studentApplications = [];
  window.history.pushState({}, '', '/');
});

afterAll(() => {
  mswServer.close();
});

describe('Phase 22 — calendar («التقويم»)', () => {
  it('admin_sees_draft_and_published_chips_and_the_day_panel_links_to_manage_details', async () => {
    const user = userEvent.setup();
    opportunitiesList = [
      buildOpportunity({ _id: 'op-pub', title: 'فرصة منشورة للتقويم' }),
      buildOpportunity({
        _id: 'op-draft',
        title: 'مسودة فرصة للتقويم',
        status: 'draft',
        startAt: currentMonthIso(10).replace('T08', 'T11'),
        endAt: currentMonthIso(10).replace('T08', 'T12'),
      }),
    ];
    renderAppAt('/calendar', buildUser());

    const cell = await screen.findByTestId(`calendar-day-${currentMonthKey(10)}`);
    await within(cell).findByText('فرصة منشورة للتقويم');
    const draftChipText = within(cell).getByText('مسودة فرصة للتقويم');
    // The draft chip is the dashed-amber staff-only treatment.
    expect(draftChipText.parentElement?.className).toContain('border-dashed');

    await user.click(cell);
    const panel = screen.getByTestId('calendar-day-panel');
    expect(within(panel).getByText('فرصة منشورة للتقويم')).toBeInTheDocument();
    expect(within(panel).getByText('مسودة فرصة للتقويم')).toBeInTheDocument();
    const row = within(panel).getByText('فرصة منشورة للتقويم').closest('a');
    expect(row).toHaveAttribute('href', '/opportunities/manage/op-pub');
  });

  it('student_sees_only_accepted_opportunities_never_pending_or_waitlisted', async () => {
    const user = userEvent.setup();
    studentApplications = [
      buildApplication(
        'accepted',
        buildOpportunity({
          _id: 'op-acc',
          title: 'فرصة مقبولة للطالب',
          startAt: currentMonthIso(12),
          endAt: currentMonthIso(12).replace('T08', 'T10'),
        })
      ),
      buildApplication(
        'pending',
        buildOpportunity({
          _id: 'op-pen',
          title: 'فرصة معلقة للطالب',
          startAt: currentMonthIso(12),
          endAt: currentMonthIso(12).replace('T08', 'T10'),
        })
      ),
      buildApplication(
        'waitlisted',
        buildOpportunity({
          _id: 'op-wait',
          title: 'فرصة انتظار للطالب',
          startAt: currentMonthIso(13),
          endAt: currentMonthIso(13).replace('T08', 'T10'),
        })
      ),
    ];
    renderAppAt('/calendar', buildStudentUser());

    const cell = await screen.findByTestId(`calendar-day-${currentMonthKey(12)}`);
    await within(cell).findByText('فرصة مقبولة للطالب');
    expect(screen.queryByText('فرصة معلقة للطالب')).not.toBeInTheDocument();
    expect(screen.queryByText('فرصة انتظار للطالب')).not.toBeInTheDocument();

    await user.click(cell);
    const panel = screen.getByTestId('calendar-day-panel');
    expect(within(panel).getByText('فرصة مقبولة للطالب')).toBeInTheDocument();
    const row = within(panel).getByText('فرصة مقبولة للطالب').closest('a');
    expect(row).toHaveAttribute('href', '/opportunities/op-acc');
  });

  it('month_navigation_moves_to_the_next_month_and_reveals_its_opportunities', async () => {
    const user = userEvent.setup();
    const today = getCairoDay(new Date());
    const next = shiftMonth(today.year, today.month, 1);
    // Day 20 sits outside the current grid's trailing adjacent-month cells.
    const nextMonthStart = new Date(Date.UTC(next.year, next.month - 1, 20, 8)).toISOString();
    opportunitiesList = [
      buildOpportunity({
        _id: 'op-next-month',
        title: 'فرصة الشهر القادم',
        startAt: nextMonthStart,
        endAt: nextMonthStart.replace('T08', 'T10'),
        registrationDeadline: nextMonthStart,
      }),
    ];
    renderAppAt('/calendar', buildUser());

    await screen.findByRole('heading', {
      level: 2,
      name: formatMonthTitleAr(today.year, today.month),
    });
    expect(screen.queryByText('فرصة الشهر القادم')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: AR.calendar.nextMonth }));

    await screen.findByRole('heading', {
      level: 2,
      name: formatMonthTitleAr(next.year, next.month),
    });
    const pad = (value: number) => String(value).padStart(2, '0');
    const nextKey = `${next.year}-${pad(next.month)}-20`;
    const cell = screen.getByTestId(`calendar-day-${nextKey}`);
    expect(within(cell).getByText('فرصة الشهر القادم')).toBeInTheDocument();
  });
});
