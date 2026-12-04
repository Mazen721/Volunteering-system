import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter } from 'react-router-dom';
import { setStoredToken } from '../api/client';
import { NotificationsBell } from '../components/NotificationsBell';
import { VolunteersTable, suspensionsCountLabel } from '../components/volunteers/VolunteersTable';
import { AR } from '../constants/ar';
import { FACULTIES } from '../constants/enums';
import { AuthProvider } from '../context/AuthProvider.tsx';
import { ToastProvider } from '../context/ToastProvider.tsx';
import { StudentProfilePage } from '../pages/StudentProfilePage';
import type { AppNotification, AuthUser, Volunteer } from '../types';
import { formatNumber } from '../utils/format';

const API_BASE = 'http://localhost:5000/api';
const FACULTY_A = FACULTIES[0];

function buildUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'user-1',
    email: 'user@mnu.edu.eg',
    fullName: 'مستخدم تجريبي',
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
    absenceCount: 0,
    activitiesSuspended: false,
    suspensionsCount: 0,
    ...overrides,
  };
}

function buildNotification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    _id: 'notif-1',
    type: 'partnership_request',
    title: 'طلب شراكة جديد من جمعية نور الخير الخيرية',
    body: 'وصل طلب شراكة خارجية جديد بانتظار مراجعتك.',
    link: '/partnership-requests',
    opportunity: null,
    read: false,
    createdAt: '2026-12-04T10:00:00.000Z',
    ...overrides,
  };
}

let activeUser: AuthUser | null = null;
let staffNotifications: AppNotification[] = [];
let markReadCalls = 0;

const mswServer = setupServer(
  http.get(`${API_BASE}/auth/me`, () => {
    if (!activeUser) {
      return HttpResponse.json({ message: 'جلسة الدخول غير صالحة أو منتهية' }, { status: 401 });
    }
    return HttpResponse.json({ user: activeUser });
  }),
  http.get(`${API_BASE}/notifications`, () => {
    return HttpResponse.json({
      notifications: staffNotifications,
      unreadCount: staffNotifications.filter((item) => !item.read).length,
    });
  }),
  http.post(`${API_BASE}/notifications/mark-read`, () => {
    markReadCalls += 1;
    staffNotifications = staffNotifications.map((item) => ({ ...item, read: true }));
    return HttpResponse.json({ updated: 1 });
  })
);

function renderWithAuth(node: React.ReactNode) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>{node}</ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

beforeAll(() => {
  mswServer.listen({ onUnhandledFrame: 'error' });
});

afterEach(() => {
  mswServer.resetHandlers();
  activeUser = null;
  staffNotifications = [];
  markReadCalls = 0;
});

afterAll(() => {
  mswServer.close();
});

describe('Phase 30 — staff notification bell', () => {
  it.each([
    ['admin', 'مسؤول النظام'],
    ['dean', 'عميد كلية الطب البشري'],
  ] as const)('renders the bell with unread badge and panel for %s', async (role, fullName) => {
    activeUser = buildUser({
      id: `${role}-1`,
      role,
      fullName,
      faculty: role === 'dean' ? FACULTY_A : null,
    });
    staffNotifications = [buildNotification()];
    setStoredToken(`${role}-token`);

    renderWithAuth(<NotificationsBell />);

    const bell = await screen.findByRole('button', { name: AR.notifications.title });
    expect(bell).toBeTruthy();
    // Unread badge with the Arabic-Indic count.
    expect(await screen.findByText(formatNumber(1))).toBeTruthy();

    await userEvent.click(bell);
    expect(await screen.findByTestId('notifications-panel')).toBeTruthy();
    expect(screen.getByText('طلب شراكة جديد من جمعية نور الخير الخيرية')).toBeTruthy();
    await waitFor(() => {
      expect(markReadCalls).toBe(1);
    });
  });

  it('renders no bell when signed out', async () => {
    activeUser = null;
    renderWithAuth(<NotificationsBell />);
    // Give the provider a tick: without a stored token there is no session.
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: AR.notifications.title })).toBeNull();
    });
  });
});

function buildVolunteer(overrides: Partial<Volunteer> = {}): Volunteer {
  return {
    _id: 'vol-1',
    volunteerId: 'V-9001',
    fullName: 'طالب موقوف',
    category: 'student',
    categoryLabel: 'طالب',
    faculty: FACULTY_A,
    totalActivities: 4,
    approvedActivities: 3,
    approvedHours: 12,
    remainingHours: 18,
    eligible: false,
    linkedUserId: 'student-user-1',
    photoUrl: null,
    avatarSrc: null,
    avatarThumbSrc: null,
    hasPhoto: false,
    photoVersion: 0,
    absenceCount: 3,
    activitiesSuspended: true,
    suspensionsCount: 2,
    ...overrides,
  };
}

function renderTable(props: { canLiftSuspension?: boolean; onLiftSuspension?: () => void }) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <VolunteersTable
            volunteers={[buildVolunteer()]}
            loading={false}
            total={1}
            page={1}
            pages={1}
            onPageChange={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            canLiftSuspension={props.canLiftSuspension ?? false}
            onLiftSuspension={props.onLiftSuspension}
          />
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('Phase 30 — suspended volunteer row (admin surface)', () => {
  it('shows the suspension badges with correct pluralization', () => {
    renderTable({});
    expect(screen.getByText(AR.volunteers.suspendedBadge)).toBeTruthy();
    expect(screen.getByText(AR.volunteers.suspendedTwice)).toBeTruthy();
  });

  it('admin sees the lift action and it fires', async () => {
    const onLift = vi.fn();
    renderTable({ canLiftSuspension: true, onLiftSuspension: onLift });
    const liftButton = screen.getByRole('button', {
      name: new RegExp(AR.volunteers.liftSuspensionBtn),
    });
    await userEvent.click(liftButton);
    expect(onLift).toHaveBeenCalledTimes(1);
  });

  it('dean view shows the badges but NO lift action', () => {
    renderTable({ canLiftSuspension: false, onLiftSuspension: vi.fn() });
    expect(screen.getByText(AR.volunteers.suspendedBadge)).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: new RegExp(AR.volunteers.liftSuspensionBtn) })
    ).toBeNull();
  });

  it('pluralizes the suspensions counter in Arabic', () => {
    expect(suspensionsCountLabel(1)).toBe(AR.volunteers.suspendedOnce);
    expect(suspensionsCountLabel(2)).toBe(AR.volunteers.suspendedTwice);
    expect(suspensionsCountLabel(5)).toBe(
      AR.volunteers.suspendedTimes.replace('{count}', formatNumber(5))
    );
  });
});

describe('Phase 30 — apply-block reason for suspended accounts', () => {
  it('blocks a suspended viewer on an otherwise open opportunity', async () => {
    const { getApplyBlockReason } = await import('../utils/applyEligibility');
    const opportunity = {
      status: 'published' as const,
      phase: 'upcoming' as const,
      faculty: null,
      slots: { student: 5, academic: 0, admin: 0 },
    };
    expect(
      getApplyBlockReason(opportunity, {
        category: 'student',
        faculty: FACULTY_A,
        activitiesSuspended: true,
      })
    ).toBe('activitiesSuspended');
    expect(
      getApplyBlockReason(opportunity, {
        category: 'student',
        faculty: FACULTY_A,
        activitiesSuspended: false,
      })
    ).toBeNull();
    expect(AR.studentPortal.details.unavailableReasons.activitiesSuspended).toBe(
      'حسابك موقوف من التقديم على الأنشطة بسبب تكرار الغياب — برجاء مراجعة إدارة الأنشطة'
    );
  });
});

describe('Phase 30 — student profile absence section', () => {
  it('shows the absence count and the suspension notice while suspended', async () => {
    activeUser = buildUser({
      id: 'student-1',
      role: 'student',
      email: 'student@mnu.edu.eg',
      faculty: FACULTY_A,
      absenceCount: 3,
      activitiesSuspended: true,
      suspensionsCount: 1,
    });
    staffNotifications = [];
    setStoredToken('student-token');

    renderWithAuth(<StudentProfilePage />);

    expect(await screen.findByText(AR.studentPortal.profile.absenceTitle)).toBeTruthy();
    expect(screen.getByText(AR.studentPortal.profile.absenceCountLabel)).toBeTruthy();
    expect(
      screen.getByText(new RegExp(AR.studentPortal.profile.absenceSuspendedNotice.slice(0, 30)))
    ).toBeTruthy();
  });

  it('shows the absence count without a notice when not suspended', async () => {
    activeUser = buildUser({
      id: 'student-2',
      role: 'student',
      email: 'student2@mnu.edu.eg',
      faculty: FACULTY_A,
      absenceCount: 1,
      activitiesSuspended: false,
      suspensionsCount: 0,
    });
    staffNotifications = [];
    setStoredToken('student-token-2');

    renderWithAuth(<StudentProfilePage />);

    expect(await screen.findByText(AR.studentPortal.profile.absenceTitle)).toBeTruthy();
    expect(screen.queryByText(AR.studentPortal.profile.absenceSuspendedNotice)).toBeNull();
  });
});
