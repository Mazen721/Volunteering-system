import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import App from '../App';
import { setStoredToken } from '../api/client';
import { AR } from '../constants/ar';
import { FACULTIES } from '../constants/enums';
import type { Application, AuthUser, Opportunity } from '../types';
import { formatNumber } from '../utils/format';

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

function buildApplication(overrides: Partial<Application> = {}): Application {
  return {
    _id: 'app-1',
    opportunity: 'op-1',
    volunteer: {
      volunteerId: '20260001',
      fullName: 'أحمد محمد علي',
      category: 'student',
      faculty: FACULTY_A,
    },
    user: 'student-user-1',
    faculty: FACULTY_A,
    category: 'student',
    status: 'accepted',
    note: '',
    decidedBy: null,
    decidedAt: null,
    attended: false,
    checkedInAt: null,
    hoursGranted: 0,
    appliedAt: '2026-11-10T08:00:00.000Z',
    createdAt: '2026-11-10T08:00:00.000Z',
    updatedAt: '2026-11-10T08:00:00.000Z',
    ...overrides,
  };
}

let activeUser: AuthUser | null = null;
let opportunitiesList: Opportunity[] = [];
let applicantsList: Application[] = [];
let liveAttendees: Application[] = [];

const mswServer = setupServer(
  http.get(`${API_BASE}/registrations`, () => {
    return HttpResponse.json({ registrations: [] });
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
  http.get(`${API_BASE}/opportunities/:id/live`, () => {
    const accepted = liveAttendees.length;
    const checkedIn = liveAttendees.filter((attendee) => attendee.attended).length;
    return HttpResponse.json({
      opportunity: opportunitiesList[0] ?? buildOpportunity(),
      counters: { accepted, checkedIn, notArrived: accepted - checkedIn },
      attendees: liveAttendees,
    });
  }),
  http.get(`${API_BASE}/opportunities/:id/applications`, () => {
    return HttpResponse.json({ applications: applicantsList, readOnly: false });
  }),
  http.get(`${API_BASE}/opportunities/:id`, ({ params }) => {
    const opportunity = opportunitiesList.find((entry) => entry._id === params.id);
    if (!opportunity) {
      return HttpResponse.json({ message: 'الفرصة التطوعية غير موجودة' }, { status: 404 });
    }
    return HttpResponse.json({ opportunity });
  })
);

function renderAppAt(route: string, user: AuthUser) {
  activeUser = user;
  setStoredToken('phase21-token');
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
  applicantsList = [];
  liveAttendees = [];
  window.history.pushState({}, '', '/');
});

afterAll(() => {
  mswServer.close();
});

function cardOf(title: string): HTMLElement {
  const card = screen.getByText(title).closest('article');
  if (!card) throw new Error(`card not found for ${title}`);
  return card;
}

function cardTitles(): string[] {
  return screen
    .getAllByTestId('manage-opportunity-card')
    .map((card) => card.querySelector('h3')?.textContent ?? '');
}

describe('Phase 21 — manage page card redesign', () => {
  it('renders_cards_newest_first_and_marks_only_the_newest_with_the_new_badge', async () => {
    opportunitiesList = [
      buildOpportunity({ _id: 'op-old', title: 'فرصة أقدم', createdAt: '2026-10-01T00:00:00.000Z' }),
      buildOpportunity({
        _id: 'op-new',
        title: 'فرصة أحدث',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ];
    renderAppAt('/opportunities/manage', buildUser());

    await screen.findByText('فرصة أحدث');
    expect(cardTitles()).toEqual(['فرصة أحدث', 'فرصة أقدم']);
    expect(within(cardOf('فرصة أحدث')).getByText(AR.opportunities.newBadge)).toBeInTheDocument();
    expect(within(cardOf('فرصة أقدم')).queryByText(AR.opportunities.newBadge)).not.toBeInTheDocument();
    // The current tab is the default view and reports its live count.
    const currentTab = screen.getByRole('tab', { name: new RegExp(AR.opportunities.currentTab) });
    expect(within(currentTab).getByText(formatNumber(2))).toBeInTheDocument();
  });

  it('archive_tab_shows_final_numbers_and_never_remaining_seats_wording', async () => {
    const user = userEvent.setup();
    opportunitiesList = [
      buildOpportunity({ _id: 'op-cur', title: 'فرصة حالية' }),
      buildOpportunity({
        _id: 'op-ended',
        title: 'فرصة منتهية بأماكن فاضية',
        status: 'published',
        phase: 'ended',
        startAt: '2026-11-20T07:00:00.000Z',
        endAt: '2026-11-20T09:00:00.000Z',
        registrationDeadline: '2026-11-18T07:00:00.000Z',
      }),
    ];
    renderAppAt('/opportunities/manage', buildUser());

    await screen.findByText('فرصة حالية');
    expect(screen.queryByText('فرصة منتهية بأماكن فاضية')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: new RegExp(AR.opportunities.archiveTab) }));

    const endedCard = await waitFor(() => cardOf('فرصة منتهية بأماكن فاضية'));
    // 1 accepted of 25 with 24 seats never filled: final numbers only.
    expect(within(endedCard).getByTestId('manage-card-state-line')).toHaveTextContent(
      `${formatNumber(1)} من ${formatNumber(25)}`
    );
    expect(within(endedCard).queryByText(/متبقّي/)).not.toBeInTheDocument();
    expect(within(endedCard).getByText(AR.opportunities.endedBadge)).toBeInTheDocument();
    // The published-but-ended card still offers completion from the archive.
    expect(
      within(endedCard).getByRole('button', { name: new RegExp(AR.opportunities.completeBtn) })
    ).toBeInTheDocument();
  });

  it('sort_select_reorders_the_cards', async () => {
    const user = userEvent.setup();
    opportunitiesList = [
      buildOpportunity({
        _id: 'op-a',
        title: 'فرصة أ',
        createdAt: '2026-10-01T00:00:00.000Z',
        startAt: '2027-03-01T07:00:00.000Z',
      }),
      buildOpportunity({
        _id: 'op-b',
        title: 'فرصة ب',
        createdAt: '2026-12-01T00:00:00.000Z',
        startAt: '2027-01-01T07:00:00.000Z',
      }),
    ];
    renderAppAt('/opportunities/manage', buildUser());

    await screen.findByText('فرصة ب');
    expect(cardTitles()).toEqual(['فرصة ب', 'فرصة أ']);

    const sortSelect = screen.getByLabelText(AR.opportunities.sortLabel);
    await user.selectOptions(sortSelect, 'oldest');
    expect(cardTitles()).toEqual(['فرصة أ', 'فرصة ب']);

    await user.selectOptions(sortSelect, 'soonest');
    expect(cardTitles()).toEqual(['فرصة ب', 'فرصة أ']);

    await user.selectOptions(sortSelect, 'farthest');
    expect(cardTitles()).toEqual(['فرصة أ', 'فرصة ب']);
  });

  it('shows_the_live_attendance_action_only_on_a_live_card', async () => {
    opportunitiesList = [
      buildOpportunity({ _id: 'op-up', title: 'فرصة قادمة' }),
      buildOpportunity({
        _id: 'op-live',
        title: 'فرصة جارية',
        phase: 'in_progress',
        checkInOpen: true,
      }),
    ];
    renderAppAt('/opportunities/manage', buildUser());

    await screen.findByText('فرصة جارية');
    expect(
      within(cardOf('فرصة جارية')).getByRole('link', {
        name: new RegExp(AR.opportunities.liveBtn),
      })
    ).toBeInTheDocument();
    expect(within(cardOf('فرصة جارية')).getByText(AR.opportunities.liveNowBadge)).toBeInTheDocument();
    expect(
      within(cardOf('فرصة قادمة')).queryByRole('link', {
        name: new RegExp(AR.opportunities.liveBtn),
      })
    ).not.toBeInTheDocument();
  });

  it('details_page_shows_the_attendance_record_of_an_ended_opportunity', async () => {
    opportunitiesList = [
      buildOpportunity({
        _id: 'op-ended',
        title: 'قافلة منتهية موثقة',
        status: 'completed',
        phase: 'ended',
        hours: 8,
        startAt: '2026-11-20T07:00:00.000Z',
        endAt: '2026-11-20T11:00:00.000Z',
      }),
    ];
    applicantsList = [
      buildApplication({ _id: 'app-1', status: 'accepted', attended: true }),
      buildApplication({
        _id: 'app-2',
        status: 'accepted',
        attended: true,
        volunteer: {
          volunteerId: '20260002',
          fullName: 'سارة محمود حسن',
          category: 'student',
          faculty: FACULTY_A,
        },
      }),
      buildApplication({
        _id: 'app-3',
        status: 'accepted',
        attended: false,
        volunteer: {
          volunteerId: '20260003',
          fullName: 'نور طاهر حسين',
          category: 'student',
          faculty: FACULTY_A,
        },
      }),
    ];
    liveAttendees = [
      buildApplication({
        _id: 'app-1',
        status: 'accepted',
        attended: true,
        checkedInAt: '2026-11-20T07:05:00.000Z',
        hoursGranted: 8,
      }),
      buildApplication({
        _id: 'app-2',
        status: 'accepted',
        attended: true,
        checkedInAt: '2026-11-20T07:20:00.000Z',
        hoursGranted: 8,
        volunteer: {
          volunteerId: '20260002',
          fullName: 'سارة محمود حسن',
          category: 'student',
          faculty: FACULTY_A,
        },
      }),
      buildApplication({
        _id: 'app-3',
        status: 'accepted',
        attended: false,
        absenceCount: 1,
        volunteer: {
          volunteerId: '20260003',
          fullName: 'نور طاهر حسين',
          category: 'student',
          faculty: FACULTY_A,
        },
      }),
    ];
    renderAppAt('/opportunities/manage/op-ended', buildUser());

    expect(await screen.findByText('قافلة منتهية موثقة')).toBeInTheDocument();
    expect(await screen.findByText(AR.opportunities.details.attendanceTitle)).toBeInTheDocument();

    const attendees = within(screen.getByTestId('details-attendees-list'));
    expect(attendees.getByText('أحمد محمد علي')).toBeInTheDocument();
    expect(attendees.getByText('سارة محمود حسن')).toBeInTheDocument();
    expect(attendees.queryByText('نور طاهر حسين')).not.toBeInTheDocument();

    const absent = within(screen.getByTestId('details-absent-list'));
    expect(absent.getByText('نور طاهر حسين')).toBeInTheDocument();
    expect(absent.getByText(AR.opportunities.absenceOnce)).toBeInTheDocument();

    // Total credited = 2 attendees × 8 hours.
    expect(
      screen.getByText(
        AR.opportunities.details.totalCreditedLabel.replace('{hours}', formatNumber(16))
      )
    ).toBeInTheDocument();
  });

  it('details_page_for_an_upcoming_opportunity_shows_the_applications_summary', async () => {
    opportunitiesList = [buildOpportunity({ _id: 'op-up', title: 'فرصة لم تبدأ' })];
    applicantsList = [
      buildApplication({ _id: 'app-1', status: 'accepted' }),
      buildApplication({
        _id: 'app-2',
        status: 'pending',
        volunteer: {
          volunteerId: '20260002',
          fullName: 'منى إبراهيم',
          category: 'student',
          faculty: FACULTY_A,
        },
      }),
    ];
    renderAppAt('/opportunities/manage/op-up', buildUser());

    expect(await screen.findByText('فرصة لم تبدأ')).toBeInTheDocument();
    expect(
      await screen.findByText(AR.opportunities.details.summaryTitle)
    ).toBeInTheDocument();
    expect(screen.getByText(AR.opportunities.details.notStartedNote)).toBeInTheDocument();
    expect(screen.queryByText(AR.opportunities.details.attendanceTitle)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        AR.opportunities.details.statusCountLine
          .replace('{status}', AR.opportunities.applicationStatuses.accepted)
          .replace('{count}', formatNumber(1))
      )
    ).toBeInTheDocument();
  });

  it('details_page_surfaces_the_standard_not_found_for_an_unknown_id', async () => {
    opportunitiesList = [];
    renderAppAt('/opportunities/manage/op-missing', buildUser());

    expect(
      await screen.findByText(AR.opportunities.details.errorTitle)
    ).toBeInTheDocument();
    expect(screen.getByText('الفرصة التطوعية غير موجودة')).toBeInTheDocument();
  });
});
