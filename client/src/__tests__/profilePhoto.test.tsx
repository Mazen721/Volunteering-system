import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import { setStoredToken } from '../api/client';
import { Avatar } from '../components/Avatar';
import { AvatarCropDialog } from '../components/AvatarCropDialog';
import { ApplicantsModal } from '../components/opportunities/ApplicantsModal';
import { LiveAttendeesTable } from '../components/opportunities/LiveAttendeesTable';
import { VolunteersTable } from '../components/volunteers/VolunteersTable';
import { AuthProvider } from '../context/AuthProvider';
import { ToastProvider } from '../context/ToastProvider';
import {
  clampCropState,
  isSourceLargeEnough,
  sourceRect,
  workingCopySize,
  zoomAtPoint,
  zoomCap,
} from '../utils/cropGeometry';
import { CropLoadError, loadCropImage } from '../utils/cropLoad';
import type { LoadedCropImage } from '../utils/cropLoad';
import { AR } from '../constants/ar';
import { FACULTIES } from '../constants/enums';
import type { Application, AuthUser, StudentDashboardSummary, Volunteer } from '../types';
import { getAvatarIdentity, AVATAR_PALETTE } from '../utils/avatar';

// ── Shared setup (this file grows in P-2/P-3: keep fixtures/handlers here) ──

const API_BASE = 'http://localhost:5000/api';
const FACULTY_A = FACULTIES[0];
const TOKEN = 'profile-photo-test-token';

// Signed render URLs (photo-loading fix) derived from a fixture's plain
// photoUrl, mirroring what the server DTO builders mint: the token binds
// the user id + photo version.
function signedSrcFor(photoUrl: string | null): { avatarSrc: string | null; avatarThumbSrc: string | null } {
  const match = photoUrl ? /\/api\/users\/([^/]+)\/photo\?v=(\d+)/.exec(photoUrl) : null;
  if (!match) return { avatarSrc: null, avatarThumbSrc: null };
  return {
    avatarSrc: `/api/users/${match[1]}/photo?t=test-token-${match[1]}-v${match[2]}`,
    avatarThumbSrc: `/api/users/${match[1]}/photo/thumb?t=test-token-${match[1]}-v${match[2]}`,
  };
}

function buildUser(overrides: Partial<AuthUser> = {}): AuthUser {
  const user: AuthUser = {
    id: 'user-1',
    email: 'user@mnu.edu.eg',
    fullName: 'أحمد محمد السيد',
    role: 'student',
    status: 'active',
    faculty: FACULTY_A,
    volunteer: 'volunteer-1',
    interests: [],
    registration: {
      volunteerId: '20260001',
      category: 'student',
      faculty: FACULTY_A,
      facultyMismatch: false,
    },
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
  if (user.photoUrl && overrides.avatarSrc === undefined) {
    Object.assign(user, signedSrcFor(user.photoUrl));
  }
  return user;
}

function buildSummary(): StudentDashboardSummary {
  return {
    volunteer: {
      _id: 'volunteer-1',
      volunteerId: '20260001',
      fullName: 'أحمد محمد السيد',
      category: 'student',
      faculty: FACULTY_A,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    approvedHours: 0,
    pendingHours: 0,
    certificateHours: 30,
    remainingHours: 30,
    eligible: false,
    eventsAttended: 0,
    happeningNow: [],
    upcomingAccepted: [],
    activeApplications: [],
    recentActivities: [],
  };
}

let activeUser: AuthUser | null = null;
let putPhotoCalls = 0;
let deletePhotoCalls = 0;
let dismissNoticeCalls = 0;
let putPhotoShouldFail = false;
let photoRequests: {
  id: string;
  version: string | null;
  authorization: string | null;
  ifNoneMatch: string | null;
}[] = [];
let failingPhotoIds = new Set<string>();

const server = setupServer(
  http.get(`${API_BASE}/auth/me`, () => {
    if (!activeUser) {
      return HttpResponse.json({ message: 'جلسة الدخول غير صالحة' }, { status: 401 });
    }
    return HttpResponse.json({ user: activeUser });
  }),
  http.put(`${API_BASE}/auth/me/photo`, () => {
    putPhotoCalls += 1;
    if (putPhotoShouldFail || !activeUser) {
      return HttpResponse.json({ message: 'رسالة خطأ من الخادم' }, { status: 400 });
    }
    const nextVersion = activeUser.photoVersion + 1;
    const photoUrl = `/api/users/${activeUser.id}/photo?v=${nextVersion}`;
    return HttpResponse.json({
      user: {
        ...activeUser,
        hasPhoto: true,
        photoVersion: nextVersion,
        photoUrl,
        ...signedSrcFor(photoUrl),
      },
    });
  }),
  http.delete(`${API_BASE}/auth/me/photo`, () => {
    deletePhotoCalls += 1;
    if (!activeUser) {
      return HttpResponse.json({ message: 'جلسة الدخول غير صالحة' }, { status: 401 });
    }
    return HttpResponse.json({
      user: {
        ...activeUser,
        hasPhoto: false,
        photoVersion: activeUser.photoVersion + 1,
        photoUrl: null,
        avatarSrc: null,
        avatarThumbSrc: null,
      },
    });
  }),
  http.post(`${API_BASE}/auth/me/photo-removal-notice/dismiss`, () => {
    dismissNoticeCalls += 1;
    if (!activeUser) {
      return HttpResponse.json({ message: 'جلسة الدخول غير صالحة' }, { status: 401 });
    }
    return HttpResponse.json({ user: { ...activeUser, photoRemovedNoticeAt: null } });
  }),
  http.get(`${API_BASE}/notifications`, () =>
    HttpResponse.json({ notifications: [], unreadCount: 0 })
  ),
  http.get(`${API_BASE}/registrations`, () =>
    HttpResponse.json({ registrations: [], total: 0 })
  ),
  http.get(`${API_BASE}/stats/me`, () => HttpResponse.json(buildSummary())),
  http.get(`${API_BASE}/opportunities`, () => HttpResponse.json({ opportunities: [] })),
  http.get(`${API_BASE}/news`, () =>
    HttpResponse.json({ news: [], nextCursor: null, total: 0 })
  ),
  http.get(`${API_BASE}/users/:id/photo`, ({ request, params }) => {
    const id = String(params.id);
    const url = new URL(request.url);
    const version = url.searchParams.get('v');
    photoRequests.push({
      id,
      version,
      authorization: request.headers.get('authorization'),
      ifNoneMatch: request.headers.get('if-none-match'),
    });
    if (failingPhotoIds.has(id)) {
      return HttpResponse.json({ message: 'خطأ' }, { status: 500 });
    }
    const etag = `"etag-${id}-v${version ?? '0'}"`;
    if (request.headers.get('if-none-match') === etag) {
      return new HttpResponse(null, { status: 304, headers: { ETag: etag } });
    }
    return new HttpResponse(new Uint8Array([137, 80, 78, 71]), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg', ETag: etag },
    });
  })
);

// ── Object URL stubs (jsdom has none) ───────────────────────────────────────

let objectUrlCounter = 0;
const createdObjectUrls: string[] = [];
const revokedObjectUrls: string[] = [];
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => {
    objectUrlCounter += 1;
    const url = `blob:mock-${objectUrlCounter}`;
    createdObjectUrls.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    revokedObjectUrls.push(url);
  });
  server.listen();
});

afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
  activeUser = null;
  putPhotoCalls = 0;
  deletePhotoCalls = 0;
  dismissNoticeCalls = 0;
  putPhotoShouldFail = false;
  delete (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
  photoRequests = [];
  failingPhotoIds = new Set();
  createdObjectUrls.length = 0;
  revokedObjectUrls.length = 0;
  window.history.pushState({}, '', '/');
});

afterAll(() => {
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  server.close();
});

function renderAppAt(route: string, user: AuthUser) {
  activeUser = user;
  setStoredToken(TOKEN);
  window.history.pushState({}, '', route);
  return render(<App />);
}

// ── T032: signed-URL photo rendering (photo-loading fix) ────────────────────

describe('Avatar signed rendering (T032)', () => {
  it('renders_a_native_img_immediately_on_the_resolved_signed_url', () => {
    render(
      <Avatar
        name="أحمد محمد"
        src="/api/users/user-9/photo/thumb?t=test-token-user-9-v1"
      />
    );

    const avatar = screen.getByRole('img', { name: 'أحمد محمد' });
    const img = avatar.querySelector('img');
    expect(img).not.toBeNull();
    // The src is the absolute signed URL, present synchronously — the
    // browser loads it; no blob fetch, no object URL, no client request
    // through the API client (the MSW photo route records nothing).
    expect(img?.getAttribute('src')).toBe(
      'http://localhost:5000/api/users/user-9/photo/thumb?t=test-token-user-9-v1'
    );
    expect(photoRequests).toHaveLength(0);
  });

  it('never_shows_initials_while_a_photo_is_loading', () => {
    render(
      <Avatar name="أحمد محمد" src="/api/users/user-9/photo/thumb?t=test-token-user-9-v1" />
    );
    const avatar = screen.getByRole('img', { name: 'أحمد محمد' });
    // jsdom never fires img load, so this IS the loading state: the circle
    // holds the calm placeholder + the (invisible) img — no initials text.
    expect(avatar.textContent).toBe('');
    expect(avatar.querySelector('img')).not.toBeNull();
  });
});

// ── T033: initials + colour derivation ──────────────────────────────────────

describe('Avatar identity derivation (T033)', () => {
  it('drops_title_tokens_and_uses_the_letter_after_al_for_prefixed_tokens', () => {
    // «الشاذلي» contributes ش (the letter after «الـ»); أحمد contributes أ as written.
    expect(getAvatarIdentity('د. أحمد الشاذلي').initials).toBe('أش');
    expect(getAvatarIdentity('دكتور أحمد الشاذلي').initials).toBe('أش');
    expect(getAvatarIdentity('أستاذ محمد العربي').initials).toBe('مع');
  });

  it('treats_abd_compounds_as_one_unit', () => {
    expect(getAvatarIdentity('عبد الرحمن محمد').initials).toBe('عم');
    expect(getAvatarIdentity('عبد الله').initials).toBe('عب');
  });

  it('normalises_tatweel_diacritics_and_nbsp_to_the_same_identity', () => {
    const plain = getAvatarIdentity('أحمد الشاذلي');
    expect(getAvatarIdentity('أحمـــد الشاذلي')).toEqual(plain);
    expect(getAvatarIdentity('أَحْمَد الشَّاذلي')).toEqual(plain);
    expect(getAvatarIdentity('أحمد الشاذلي')).toEqual(plain);
    expect(getAvatarIdentity('  أحمد   الشاذلي  ')).toEqual(plain);
  });

  it('a_single_token_name_yields_its_first_two_letters', () => {
    expect(getAvatarIdentity('أحمد').initials).toBe('أح');
    // Single «الـ» unit: the two letters after the prefix.
    expect(getAvatarIdentity('العربي').initials).toBe('عر');
  });

  it('namesakes_produce_identical_initials_and_colour_by_design', () => {
    const first = getAvatarIdentity('سارة محمود حسن');
    const second = getAvatarIdentity('سارة محمود حسن');
    expect(second).toEqual(first);
    expect(AVATAR_PALETTE).toContain(first.color);
  });

  it('a_blank_name_yields_empty_initials_and_the_first_palette_colour', () => {
    const identity = getAvatarIdentity('   ');
    expect(identity.initials).toBe('');
    expect(identity.color).toBe(AVATAR_PALETTE[0]);
  });
});

// ── T034: Avatar + Navbar ───────────────────────────────────────────────────

describe('Avatar component (T034)', () => {
  it('renders_the_photo_img_right_away_with_no_initials_flash', () => {
    render(<Avatar name="أحمد الشاذلي" src="/api/users/user-5/photo?t=test-token-user-5-v1" />);

    const avatar = screen.getByRole('img', { name: 'أحمد الشاذلي' });
    const img = avatar.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe(
      'http://localhost:5000/api/users/user-5/photo?t=test-token-user-5-v1'
    );
    expect(avatar.textContent).toBe('');
  });

  it('falls_back_to_initials_only_after_the_photo_fails_to_load', () => {
    render(
      <Avatar name="أحمد الشاذلي" src="/api/users/user-broken/photo?t=test-token-user-broken-v1" />
    );
    const avatar = screen.getByRole('img', { name: 'أحمد الشاذلي' });
    const img = avatar.querySelector('img');
    expect(img).not.toBeNull();
    expect(avatar.textContent).toBe('');

    fireEvent.error(img as HTMLImageElement);

    expect(avatar.querySelector('img')).toBeNull();
    expect(avatar.textContent).toBe('أش');
  });

  it('a_null_src_renders_initials_and_no_img', async () => {
    render(<Avatar name="أحمد الشاذلي" src={null} />);
    const avatar = screen.getByRole('img', { name: 'أحمد الشاذلي' });
    expect(avatar.textContent).toBe('أش');
    expect(avatar.querySelector('img')).toBeNull();
    await Promise.resolve();
    expect(photoRequests).toHaveLength(0);
  });
});

describe('Navbar user block (T034)', () => {
  it.each(['admin', 'dean', 'student'] as const)(
    'shows_no_role_label_and_a_menu_trigger_for_%s',
    async (role) => {
      const user = buildUser({ role });
      const { container } = renderAppAt('/news', user);

      await screen.findAllByRole('button', {
        name: AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName),
      });
      const header = container.querySelector('header');
      expect(header).not.toBeNull();

      // No role label anywhere inside the header while the menu is closed,
      // for any role (the role line lives inside the closed menu only).
      expect(header?.textContent ?? '').not.toContain(AR.roles[role]);

      const triggers = screen.getAllByRole('button', {
        name: AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName),
      });
      // Desktop + mobile instances.
      expect(triggers.length).toBeGreaterThanOrEqual(2);
      for (const trigger of triggers) {
        expect(trigger.getAttribute('title')).toBe(user.fullName);
        expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
      }

      // The desktop name span carries the breakpoint caps + hidden xl:block.
      const nameSpan = [...header!.querySelectorAll('span')].find(
        (span) => span.textContent === user.fullName && span.className.includes('truncate')
      );
      expect(nameSpan).toBeDefined();
      expect(nameSpan?.className).toContain('hidden');
      expect(nameSpan?.className).toContain('xl:block');
      expect(nameSpan?.className).toContain('xl:max-w-[112px]');
      expect(nameSpan?.className).toContain('min-[1440px]:max-w-[180px]');
      expect(nameSpan?.className).toContain('2xl:max-w-[200px]');

      // No standalone logout control anywhere in the bar: logout exists
      // only inside the (closed) menu.
      expect(
        within(header as HTMLElement).queryByRole('button', { name: AR.nav.logout })
      ).toBeNull();
      expect(screen.queryByRole('menu')).toBeNull();

      // No pending notice → no gold dot inside the triggers.
      for (const trigger of triggers) {
        expect(trigger.querySelector('span[class*="h-2.5"]')).toBeNull();
      }
    }
  );

  it('shows_the_gold_dot_exactly_when_a_removal_notice_is_pending', async () => {
    const user = buildUser({
      role: 'dean',
      photoRemovedNoticeAt: '2026-11-30T10:00:00.000Z',
    });
    renderAppAt('/news', user);

    const triggers = await screen.findAllByRole('button', {
      name: new RegExp(user.fullName),
    });
    const userTriggers = triggers.filter(
      (trigger) => trigger.getAttribute('aria-haspopup') === 'menu'
    );
    expect(userTriggers.length).toBeGreaterThanOrEqual(2);
    for (const trigger of userTriggers) {
      expect(trigger.querySelector('span[class*="h-2.5"]')).not.toBeNull();
    }
    expect(screen.getAllByText(AR.profilePhoto.headerNoticeLabel).length).toBeGreaterThan(0);
  });

  it('opens_the_menu_with_identity_role_line_and_both_actions', async () => {
    const clicker = userEvent.setup();
    const user = buildUser({ role: 'dean' });
    renderAppAt('/news', user);

    const triggers = await screen.findAllByRole('button', {
      name: AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName),
    });
    await clicker.click(triggers[0]);
    expect(triggers[0].getAttribute('aria-expanded')).toBe('true');

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText(user.fullName)).toBeInTheDocument();
    // A dean's role line carries his faculty, as on the profile page.
    expect(
      within(menu).getByText(`${AR.roles.dean} · ${FACULTY_A}`)
    ).toBeInTheDocument();
    const profileItem = within(menu).getByRole('menuitem', {
      name: new RegExp(AR.studentPortal.nav.profile),
    });
    expect(profileItem.getAttribute('href')).toBe('/me/profile');
    expect(
      within(menu).getByRole('menuitem', { name: new RegExp(AR.nav.logout) })
    ).toBeInTheDocument();
  });

  it('the_profile_menuitem_navigates_to_the_profile_page_and_closes', async () => {
    const clicker = userEvent.setup();
    const user = buildUser({ role: 'student' });
    renderAppAt('/news', user);

    const triggers = await screen.findAllByRole('button', {
      name: AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName),
    });
    await clicker.click(triggers[0]);
    const menu = await screen.findByRole('menu');
    await clicker.click(
      within(menu).getByRole('menuitem', {
        name: new RegExp(AR.studentPortal.nav.profile),
      })
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe('/me/profile');
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes_the_menu_on_outside_click_and_on_escape', async () => {
    const clicker = userEvent.setup();
    const user = buildUser({ role: 'student' });
    renderAppAt('/news', user);

    const triggers = await screen.findAllByRole('button', {
      name: AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName),
    });

    await clicker.click(triggers[0]);
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    // A press anywhere on the page outside the trigger + menu closes it.
    // (The menu no longer renders a backdrop button: the old in-header
    // backdrop only covered the header strip — see useOutsideDismiss.)
    expect(document.querySelector('button[aria-hidden="true"]')).toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(triggers[0].getAttribute('aria-expanded')).toBe('false');

    await clicker.click(triggers[0]);
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    await clicker.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps_the_menu_open_on_inside_presses_and_toggles_it_from_the_trigger', async () => {
    const clicker = userEvent.setup();
    const user = buildUser({ role: 'student' });
    renderAppAt('/news', user);

    const triggers = await screen.findAllByRole('button', {
      name: AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName),
    });

    await clicker.click(triggers[0]);
    const menu = await screen.findByRole('menu');
    // A press inside the menu (on its identity block, not an action) must
    // not dismiss it.
    await clicker.click(within(menu).getByText(user.fullName));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(triggers[0].getAttribute('aria-expanded')).toBe('true');

    // The trigger itself still toggles the menu closed.
    await clicker.click(triggers[0]);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(triggers[0].getAttribute('aria-expanded')).toBe('false');
  });

  it('logout_lives_only_in_the_menu_and_signs_out_from_there', async () => {
    const clicker = userEvent.setup();
    const user = buildUser({ role: 'student' });
    const { container } = renderAppAt('/news', user);

    const triggers = await screen.findAllByRole('button', {
      name: AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName),
    });
    const header = container.querySelector('header') as HTMLElement;
    expect(header).not.toBeNull();
    expect(within(header).queryByRole('button', { name: AR.nav.logout })).toBeNull();

    await clicker.click(triggers[0]);
    const menu = await screen.findByRole('menu');
    await clicker.click(
      within(menu).getByRole('menuitem', { name: new RegExp(AR.nav.logout) })
    );
    await waitFor(() => {
      expect(window.location.pathname).toBe('/login');
    });
    expect(await screen.findByText(AR.auth.loginTitle)).toBeInTheDocument();
  });

  it('notifications_panel_dismisses_on_outside_press_but_not_on_inside_press', async () => {
    const clicker = userEvent.setup();
    const user = buildUser({ role: 'student' });
    renderAppAt('/news', user);

    const bell = await screen.findByRole('button', { name: AR.notifications.title });
    await clicker.click(bell);
    const panel = await screen.findByTestId('notifications-panel');
    expect(panel).toBeInTheDocument();

    // A press inside the panel must not dismiss it.
    await clicker.click(within(panel).getByText(AR.notifications.title));
    expect(screen.getByTestId('notifications-panel')).toBeInTheDocument();

    // A press anywhere else on the page closes it (document-level handler;
    // the panel renders no backdrop button of its own any more).
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('notifications-panel')).toBeNull();

    // The bell itself still toggles the panel open and closed.
    await clicker.click(bell);
    expect(await screen.findByTestId('notifications-panel')).toBeInTheDocument();
    await clicker.click(bell);
    expect(screen.queryByTestId('notifications-panel')).toBeNull();
  });
});

// ── T043: crop geometry ─────────────────────────────────────────────────────

describe('Crop geometry (T043)', () => {
  it('working_copy_bounds_the_shorter_side_at_256_for_wide_sources_m_a1', () => {
    const wide = workingCopySize(4000, 300);
    expect(wide.height).toBe(256);
    expect(wide.width).toBe(3413);
    const large = workingCopySize(3000, 2000);
    expect(large.width).toBe(2048);
    expect(large.height).toBe(1365);
    expect(workingCopySize(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('zoom_cap_is_min_shorter_over_256_capped_at_4', () => {
    expect(zoomCap(512, 512)).toBe(2);
    expect(zoomCap(256, 256)).toBe(1);
    expect(zoomCap(3413, 256)).toBe(1);
    expect(zoomCap(2048, 2048)).toBe(4);
  });

  it('q5b_rule_rejects_200x200_and_accepts_the_m3_regression_set', () => {
    expect(isSourceLargeEnough(200, 200)).toBe(false);
    expect(isSourceLargeEnough(1000, 400)).toBe(true);
    expect(isSourceLargeEnough(640, 480)).toBe(true);
    expect(isSourceLargeEnough(800, 1000)).toBe(true);
  });

  it('anchor_zoom_keeps_the_anchored_source_point_fixed', () => {
    const width = 1200;
    const height = 900;
    const stage = 300;
    const state = clampCropState({ zoom: 1.2, offsetX: 10, offsetY: -5 }, width, height, stage);
    const anchor = { x: 40, y: -30 };
    const scaleBefore = (stage / Math.min(width, height)) * state.zoom;
    const sourceBefore = {
      x: width / 2 + (anchor.x - state.offsetX) / scaleBefore,
      y: height / 2 + (anchor.y - state.offsetY) / scaleBefore,
    };
    const zoomed = zoomAtPoint(state, anchor, 1.4, width, height, stage);
    const scaleAfter = (stage / Math.min(width, height)) * zoomed.zoom;
    const sourceAfter = {
      x: width / 2 + (anchor.x - zoomed.offsetX) / scaleAfter,
      y: height / 2 + (anchor.y - zoomed.offsetY) / scaleAfter,
    };
    expect(sourceAfter.x).toBeCloseTo(sourceBefore.x, 6);
    expect(sourceAfter.y).toBeCloseTo(sourceBefore.y, 6);
  });

  it('zoom_clamps_at_the_cap_and_at_1', () => {
    const state = { zoom: 1, offsetX: 0, offsetY: 0 };
    const zoomedIn = zoomAtPoint(state, { x: 0, y: 0 }, 100, 512, 512, 300);
    expect(zoomedIn.zoom).toBe(2);
    const zoomedOut = zoomAtPoint(
      { zoom: 1.5, offsetX: 0, offsetY: 0 },
      { x: 0, y: 0 },
      0.01,
      512,
      512,
      300
    );
    expect(zoomedOut.zoom).toBe(1);
  });

  it('source_rect_at_zoom_1_centred_is_the_centred_square_and_pan_shifts_it_opposite', () => {
    const centred = sourceRect({ zoom: 1, offsetX: 0, offsetY: 0 }, 1200, 900, 300);
    expect(centred.size).toBe(900);
    expect(centred.x).toBe(150);
    expect(centred.y).toBe(0);
    const panned = sourceRect({ zoom: 1, offsetX: 30, offsetY: 0 }, 1200, 900, 300);
    expect(panned.x).toBeCloseTo(60, 6);
  });
});

// ── T044: crop load path + dialog ───────────────────────────────────────────

function makeLoadedImage(width = 800, height = 600): LoadedCropImage {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, width, height };
}

/** jsdom has no real canvas 2d: stub the minimal surface the save path uses. */
function stubCanvas2d(): () => void {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.getContext = vi.fn(
    () => ({ fillStyle: '', fillRect: () => {}, drawImage: () => {} }) as never
  ) as typeof originalGetContext;
  HTMLCanvasElement.prototype.toDataURL = vi.fn(
    () => 'data:image/jpeg;base64,AAAA'
  ) as typeof originalToDataURL;
  return () => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
  };
}

describe('Crop load pre-flights (T044)', () => {
  it('rejects_heic_by_type_and_by_extension_before_any_decode', async () => {
    await expect(
      loadCropImage(new File(['x'], 'photo.bin', { type: 'image/heic' }))
    ).rejects.toMatchObject({ code: 'heic' });
    await expect(
      loadCropImage(new File(['x'], 'photo.HEIF', { type: '' }))
    ).rejects.toMatchObject({ code: 'heic' });
    await expect(
      loadCropImage(new File(['x'], 'photo.heic', { type: 'image/jpeg' }))
    ).rejects.toBeInstanceOf(CropLoadError);
  });

  it('rejects_files_over_15mb_before_decode', async () => {
    const big = new File([new Uint8Array(16 * 1024 * 1024)], 'big.jpg', {
      type: 'image/jpeg',
    });
    await expect(loadCropImage(big)).rejects.toMatchObject({ code: 'too-large' });
  });
});

describe('Avatar crop dialog (T044)', () => {
  it('a_failed_save_keeps_the_dialog_open_with_the_crop_intact_and_an_inline_error', async () => {
    const restore = stubCanvas2d();
    try {
      const onClose = vi.fn();
      render(
        <AvatarCropDialog
          image={makeLoadedImage()}
          onClose={onClose}
          onSave={() => Promise.reject(new Error('فشل الحفظ على الخادم'))}
        />
      );
      fireEvent.click(screen.getByRole('button', { name: AR.profilePhoto.savePhoto }));
      expect(await screen.findByRole('alert')).toHaveTextContent('فشل الحفظ على الخادم');
      expect(screen.getByRole('dialog', { name: AR.profilePhoto.cropTitle })).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it('closing_with_changes_asks_the_discard_confirmation_m16', async () => {
    const onClose = vi.fn();
    render(
      <AvatarCropDialog
        image={makeLoadedImage()}
        onClose={onClose}
        onSave={() => Promise.resolve()}
      />
    );
    const slider = screen.getByLabelText(AR.profilePhoto.zoomLabel);
    fireEvent.change(slider, { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: AR.profilePhoto.cancel }));
    expect(await screen.findByText(AR.profilePhoto.discardBody)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: AR.profilePhoto.discardAction }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('wheel_over_the_stage_zooms_and_prevents_the_default_page_scroll', () => {
    render(
      <AvatarCropDialog
        image={makeLoadedImage()}
        onClose={() => {}}
        onSave={() => Promise.resolve()}
      />
    );
    const stage = screen.getByTestId('crop-stage');
    const slider = screen.getByLabelText(AR.profilePhoto.zoomLabel) as HTMLInputElement;
    expect(slider.value).toBe('1');

    // The native listener is registered non-passively, so preventDefault is
    // honoured: the wheel zooms the photo and the page behind never scrolls.
    const wheelEvent = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: -240,
      clientX: 100,
      clientY: 100,
    });
    const preventDefaultSpy = vi.spyOn(wheelEvent, 'preventDefault');
    act(() => {
      stage.dispatchEvent(wheelEvent);
    });
    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);
    expect(wheelEvent.defaultPrevented).toBe(true);
    expect(Number(slider.value)).toBeGreaterThan(1);
  });

  it('locks_body_scroll_while_open_and_restores_it_on_close', () => {
    document.body.style.overflow = '';
    const { unmount } = render(
      <AvatarCropDialog
        image={makeLoadedImage()}
        onClose={() => {}}
        onSave={() => Promise.resolve()}
      />
    );
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
  });

  it('a_clean_close_needs_no_discard_confirmation', () => {
    const onClose = vi.fn();
    render(
      <AvatarCropDialog
        image={makeLoadedImage()}
        onClose={onClose}
        onSave={() => Promise.resolve()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: AR.profilePhoto.cancel }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(AR.profilePhoto.discardBody)).toBeNull();
  });

  it('at_360x640_the_save_footer_is_sticky_inside_a_92dvh_dialog', () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    try {
      render(
        <AvatarCropDialog
          image={makeLoadedImage()}
          onClose={() => {}}
          onSave={() => Promise.resolve()}
        />
      );
      const saveButton = screen.getByRole('button', { name: AR.profilePhoto.savePhoto });
      expect(saveButton).toBeInTheDocument();
      const footer = saveButton.closest('div[class*="sticky"]');
      expect(footer).not.toBeNull();
      expect(footer?.className).toContain('bottom-0');
      const dialogCard = saveButton.closest('div[class*="max-h-"]');
      expect(dialogCard?.className).toContain('max-h-[92dvh]');
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        value: originalWidth,
        configurable: true,
      });
      Object.defineProperty(window, 'innerHeight', {
        value: originalHeight,
        configurable: true,
      });
    }
  });

  it('card_level_heic_and_too_large_files_show_their_messages_and_open_nothing', async () => {
    const user = buildUser({ role: 'student' });
    const { container } = renderAppAt('/me/profile', user);
    await screen.findByText(AR.profilePhoto.cardTitle);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    fireEvent.change(input, {
      target: { files: [new File(['x'], 'photo.heic', { type: 'image/heic' })] },
    });
    expect(await screen.findByText(AR.profilePhoto.errors.heic)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: AR.profilePhoto.cropTitle })).toBeNull();
    // m11: the input was reset, so choosing the same file again re-fires.
    expect(input.value).toBe('');

    fireEvent.change(input, {
      target: {
        files: [
          new File([new Uint8Array(16 * 1024 * 1024)], 'big.jpg', { type: 'image/jpeg' }),
        ],
      },
    });
    expect(await screen.findByText(AR.profilePhoto.errors.fileTooLarge)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: AR.profilePhoto.cropTitle })).toBeNull();
    expect(input.value).toBe('');
  });
});

// ── T045: per-role profile matrix ───────────────────────────────────────────

describe('Per-role profile matrix (T045)', () => {
  it('dean_sees_photo_card_role_and_faculty_but_no_student_sections', async () => {
    const user = buildUser({ role: 'dean', registration: null });
    renderAppAt('/me/profile', user);
    await screen.findByText(AR.profilePhoto.cardTitle);
    expect(screen.getByText(AR.profilePhoto.roleLineLabel)).toBeInTheDocument();
    expect(screen.getByText(AR.roles.dean)).toBeInTheDocument();
    expect(screen.getByText(FACULTY_A)).toBeInTheDocument();
    expect(screen.getAllByText(AR.studentPortal.profile.passwordTitle).length).toBeGreaterThan(0);
    expect(screen.queryByText(AR.studentPortal.profile.interestsTitle)).toBeNull();
    expect(screen.queryByText(AR.studentPortal.profile.volunteerIdLabel)).toBeNull();
  });

  it('admin_sees_role_and_no_faculty_line_and_no_student_sections', async () => {
    const user = buildUser({ role: 'admin', faculty: null, registration: null });
    renderAppAt('/me/profile', user);
    await screen.findByText(AR.profilePhoto.cardTitle);
    expect(screen.getByText(AR.roles.admin)).toBeInTheDocument();
    expect(screen.queryByText(AR.studentPortal.profile.facultyLabel)).toBeNull();
    expect(screen.queryByText(AR.studentPortal.profile.interestsTitle)).toBeNull();
    expect(screen.queryByText(AR.studentPortal.profile.volunteerIdLabel)).toBeNull();
    expect(screen.getAllByText(AR.studentPortal.profile.passwordTitle).length).toBeGreaterThan(0);
  });

  it('student_keeps_the_full_structure_plus_photo_card_and_role', async () => {
    const user = buildUser({ role: 'student' });
    renderAppAt('/me/profile', user);
    await screen.findByText(AR.profilePhoto.cardTitle);
    expect(screen.getByText(AR.roles.student)).toBeInTheDocument();
    expect(screen.getByText(FACULTY_A)).toBeInTheDocument();
    expect(screen.getByText('20260001')).toBeInTheDocument();
    expect(screen.getByText(AR.studentPortal.profile.interestsTitle)).toBeInTheDocument();
    expect(screen.getAllByText(AR.studentPortal.profile.passwordTitle).length).toBeGreaterThan(0);
  });
});

// ── T046: removal + moderation banner ───────────────────────────────────────

describe('Own-photo removal and moderation banner (T046)', () => {
  it('removal_needs_confirmation_cancel_changes_nothing_confirm_flips_to_initials', async () => {
    const clicker = userEvent.setup();
    const user = buildUser({
      role: 'student',
      hasPhoto: true,
      photoUrl: '/api/users/user-1/photo?v=1',
      photoVersion: 1,
    });
    renderAppAt('/me/profile', user);
    const removeButton = await screen.findByRole('button', {
      name: AR.profilePhoto.remove,
    });

    await clicker.click(removeButton);
    expect(await screen.findByText(AR.profilePhoto.removeConfirmBody)).toBeInTheDocument();
    await clicker.click(screen.getByRole('button', { name: AR.common.cancel }));
    await waitFor(() => {
      expect(screen.queryByText(AR.profilePhoto.removeConfirmBody)).toBeNull();
    });
    expect(deletePhotoCalls).toBe(0);
    expect(
      screen.getByRole('button', { name: AR.profilePhoto.remove })
    ).toBeInTheDocument();

    await clicker.click(screen.getByRole('button', { name: AR.profilePhoto.remove }));
    await screen.findByText(AR.profilePhoto.removeConfirmBody);
    await clicker.click(
      screen.getByRole('button', { name: AR.profilePhoto.removeConfirmAction })
    );
    await waitFor(() => {
      expect(deletePhotoCalls).toBe(1);
      expect(screen.queryByRole('button', { name: AR.profilePhoto.remove })).toBeNull();
    });
    // No moderation banner ever follows an own removal (S7).
    expect(screen.queryByText(AR.profilePhoto.bannerTitle)).toBeNull();
  });

  it('the_banner_renders_and_only_the_dismiss_action_clears_it', async () => {
    const clicker = userEvent.setup();
    const user = buildUser({
      role: 'student',
      photoRemovedNoticeAt: '2026-11-30T10:00:00.000Z',
    });
    const { container } = renderAppAt('/me/profile', user);
    await screen.findByText(AR.profilePhoto.bannerTitle);

    // A (rejected) upload attempt does not clear the banner locally.
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'photo.heic', { type: 'image/heic' })] },
    });
    expect(await screen.findByText(AR.profilePhoto.errors.heic)).toBeInTheDocument();
    expect(screen.getByText(AR.profilePhoto.bannerTitle)).toBeInTheDocument();
    expect(dismissNoticeCalls).toBe(0);

    await clicker.click(screen.getByRole('button', { name: AR.profilePhoto.bannerDismiss }));
    await waitFor(() => {
      expect(dismissNoticeCalls).toBe(1);
      expect(screen.queryByText(AR.profilePhoto.bannerTitle)).toBeNull();
    });
  });

  it('a_successful_upload_does_not_clear_the_banner_m1', async () => {
    const restore = stubCanvas2d();
    (globalThis as { createImageBitmap?: unknown }).createImageBitmap = vi.fn(async () => ({
      width: 800,
      height: 600,
      close: () => {},
    }));
    try {
      const user = buildUser({
        role: 'student',
        photoRemovedNoticeAt: '2026-11-30T10:00:00.000Z',
      });
      const { container } = renderAppAt('/me/profile', user);
      await screen.findByText(AR.profilePhoto.bannerTitle);
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(input, {
        target: { files: [new File(['jpeg-bytes'], 'photo.jpg', { type: 'image/jpeg' })] },
      });
      expect(
        await screen.findByRole('dialog', { name: AR.profilePhoto.cropTitle })
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: AR.profilePhoto.savePhoto }));
      await waitFor(() => {
        expect(putPhotoCalls).toBe(1);
        expect(screen.queryByRole('dialog', { name: AR.profilePhoto.cropTitle })).toBeNull();
      });
      expect(screen.getByText(AR.profilePhoto.bannerTitle)).toBeInTheDocument();
      expect(dismissNoticeCalls).toBe(0);
    } finally {
      restore();
    }
  });
});

// ── P-3 fixtures: list surfaces + moderation (T053–T056) ────────────────────

const FACULTY_B = FACULTIES[1];

function buildVolunteerRow(overrides: Partial<Volunteer> = {}): Volunteer {
  const row: Volunteer = {
    _id: 'vol-doc-1',
    volunteerId: '20260001',
    fullName: 'أحمد محمد السيد',
    category: 'student',
    categoryLabel: 'طالب',
    faculty: FACULTY_A,
    totalActivities: 2,
    approvedActivities: 1,
    approvedHours: 5,
    remainingHours: 25,
    eligible: false,
    linkedUserId: 'user-vol-1',
    photoUrl: null,
    avatarSrc: null,
    avatarThumbSrc: null,
    hasPhoto: false,
    photoVersion: 0,
    ...overrides,
  };
  if (row.photoUrl && overrides.avatarSrc === undefined) {
    Object.assign(row, signedSrcFor(row.photoUrl));
  }
  return row;
}

function buildApplicationRow(overrides: Partial<Application> = {}): Application {
  const row: Application = {
    _id: 'app-1',
    opportunity: 'opp-1',
    volunteer: {
      volunteerId: '20260001',
      fullName: 'أحمد محمد السيد',
      category: 'student',
      faculty: FACULTY_A,
    },
    user: 'user-vol-1',
    faculty: FACULTY_A,
    category: 'student',
    status: 'accepted',
    note: '',
    decidedBy: null,
    decidedAt: null,
    attended: false,
    checkedInAt: null,
    hoursGranted: 0,
    appliedAt: '2026-11-01T10:00:00.000Z',
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    userPhotoUrl: null,
    userAvatarSrc: null,
    userAvatarThumbSrc: null,
    userHasPhoto: false,
    userPhotoVersion: 0,
    ...overrides,
  };
  if (row.userPhotoUrl && overrides.userAvatarSrc === undefined) {
    const signed = signedSrcFor(row.userPhotoUrl);
    row.userAvatarSrc = signed.avatarSrc;
    row.userAvatarThumbSrc = signed.avatarThumbSrc;
  }
  return row;
}

function hexToRgb(hex: string): string {
  const value = parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

function avatarIdentityIn(container: HTMLElement, name: string) {
  const avatar = container.querySelector(`[role="img"][aria-label="${name}"]`);
  expect(avatar).not.toBeNull();
  const initialsSpan = avatar?.querySelector('span');
  return {
    avatar: avatar as HTMLElement,
    initials: avatar?.textContent ?? '',
    background: initialsSpan?.style.backgroundColor ?? '',
    img: avatar?.querySelector('img') ?? null,
  };
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest('tr');
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

// Stateful moderation store shared by the P-3 MSW handlers: rows keyed by id,
// DELETE is version-targeted exactly like the server contract (§5).
interface ModerationStore {
  users: AuthUser[];
  deleteCalls: { id: string; body: { expectedPhotoVersion?: unknown; reason?: unknown } }[];
  conflictIds: Set<string>;
}

function makeModerationStore(users: AuthUser[]): ModerationStore {
  return { users, deleteCalls: [], conflictIds: new Set() };
}

function moderationHandlers(store: ModerationStore) {
  return [
    http.get(`${API_BASE}/users`, () => HttpResponse.json({ users: store.users })),
    http.delete(`${API_BASE}/users/:id/photo`, async ({ request, params }) => {
      const id = String(params.id);
      const body = (await request.json()) as {
        expectedPhotoVersion?: unknown;
        reason?: unknown;
      };
      store.deleteCalls.push({ id, body });
      const target = store.users.find((entry) => entry.id === id);
      if (!target) {
        return HttpResponse.json({ message: 'المستخدم غير موجود' }, { status: 404 });
      }
      if (store.conflictIds.has(id) || body.expectedPhotoVersion !== target.photoVersion) {
        // The photo was replaced after the admin saw it: version bumps, the
        // newer photo survives, and the removal fails 409.
        target.photoVersion += 1;
        target.hasPhoto = true;
        target.photoUrl = `/api/users/${target.id}/photo?v=${target.photoVersion}`;
        Object.assign(target, signedSrcFor(target.photoUrl));
        return HttpResponse.json(
          { message: AR.profilePhoto.moderationConflict },
          { status: 409 }
        );
      }
      target.hasPhoto = false;
      target.photoUrl = null;
      target.avatarSrc = null;
      target.avatarThumbSrc = null;
      target.photoVersion += 1;
      return HttpResponse.json({ message: 'تمت إزالة الصورة الشخصية' });
    }),
  ];
}

function volunteersHandler(volunteers: Volunteer[]) {
  return http.get(`${API_BASE}/volunteers`, () =>
    HttpResponse.json({ volunteers, total: volunteers.length, page: 1, pages: 1, certificateHours: 30 })
  );
}

function renderWithProviders(ui: Parameters<typeof render>[0], user: AuthUser) {
  activeUser = user;
  setStoredToken(TOKEN);
  return render(
    <AuthProvider>
      <ToastProvider>{ui}</ToastProvider>
    </AuthProvider>
  );
}

// ── T053: list rendering ────────────────────────────────────────────────────

describe('List surfaces render avatars (T053)', () => {
  it('volunteers_rows_show_photos_for_photo_users_and_coloured_initials_otherwise', async () => {
    const photoVolunteer = buildVolunteerRow({
      volunteerId: '20260001',
      fullName: 'أحمد محمد السيد',
      linkedUserId: 'user-vol-1',
      hasPhoto: true,
      photoVersion: 2,
      photoUrl: '/api/users/user-vol-1/photo?v=2',
    });
    const plainVolunteer = buildVolunteerRow({
      _id: 'vol-doc-2',
      volunteerId: '20260002',
      fullName: 'سارة محمود حسن',
      linkedUserId: 'user-vol-2',
    });
    server.use(volunteersHandler([photoVolunteer, plainVolunteer]));
    const admin = buildUser({
      role: 'admin',
      fullName: 'مشرف المنصة الرئيسي',
      faculty: null,
      registration: null,
    });
    const { container } = renderAppAt('/volunteers', admin);

    await screen.findByText('سارة محمود حسن');

    const photoRow = rowOf('أحمد محمد السيد');
    await waitFor(() => {
      expect(avatarIdentityIn(photoRow, 'أحمد محمد السيد').img).not.toBeNull();
    });
    expect(avatarIdentityIn(photoRow, 'أحمد محمد السيد').img?.getAttribute('src')).toBe(
      'http://localhost:5000/api/users/user-vol-1/photo/thumb?t=test-token-user-vol-1-v2'
    );

    const plain = avatarIdentityIn(rowOf('سارة محمود حسن'), 'سارة محمود حسن');
    const expected = getAvatarIdentity('سارة محمود حسن');
    expect(plain.img).toBeNull();
    expect(plain.initials).toBe(expected.initials);
    expect(plain.background).toBe(hexToRgb(expected.color));
    expect(container).toBeTruthy();
  });

  it('the_same_person_shows_identical_initials_and_colour_in_the_list_and_the_header', async () => {
    const name = 'سارة محمود حسن';
    const headerView = renderAppAt('/news', buildUser({ role: 'student', fullName: name }));
    const headerBlocks = await screen.findAllByRole('button', {
      name: AR.profilePhoto.profileLinkLabel.replace('{name}', name),
    });
    const headerAvatar = headerBlocks[0].querySelector('[role="img"]') as HTMLElement;
    const headerIdentity = {
      initials: headerAvatar.textContent,
      background: (headerAvatar.querySelector('span') as HTMLElement).style.backgroundColor,
    };
    headerView.unmount();

    const plainVolunteer = buildVolunteerRow({ fullName: name, linkedUserId: 'user-vol-2' });
    server.use(volunteersHandler([plainVolunteer]));
    renderAppAt('/volunteers', buildUser({ role: 'admin', faculty: null, registration: null }));
    await screen.findByText(name);
    const listIdentity = avatarIdentityIn(rowOf(name), name);
    expect(listIdentity.initials).toBe(headerIdentity.initials);
    expect(listIdentity.background).toBe(headerIdentity.background);
    expect(listIdentity.initials).toBe(getAvatarIdentity(name).initials);
  });

  it('volunteer_profile_header_shows_the_photo_from_the_profile_dto_t049', async () => {
    const profileVolunteer = buildVolunteerRow({
      hasPhoto: true,
      photoVersion: 3,
      photoUrl: '/api/users/user-vol-1/photo?v=3',
    });
    server.use(
      http.get(`${API_BASE}/volunteers/:volunteerId`, () =>
        HttpResponse.json({ volunteer: profileVolunteer, activities: [], certificateHours: 30 })
      )
    );
    renderAppAt(
      '/volunteers/20260001',
      buildUser({ role: 'admin', fullName: 'مشرف المنصة الرئيسي', faculty: null, registration: null })
    );
    await screen.findByText('أحمد محمد السيد');
    await waitFor(() => {
      const matches = screen
        .getAllByRole('img', { name: 'أحمد محمد السيد' })
        .filter((entry) => entry.querySelector('img'));
      expect(matches.length).toBeGreaterThan(0);
    });
  });

  it('applicants_and_live_attendee_rows_show_avatars_and_account_less_rows_show_initials', async () => {
    const photoApplicant = buildApplicationRow({
      _id: 'app-1',
      userHasPhoto: true,
      userPhotoVersion: 1,
      userPhotoUrl: '/api/users/user-vol-1/photo?v=1',
    });
    const plainApplicant = buildApplicationRow({
      _id: 'app-2',
      user: 'user-vol-2',
      volunteer: {
        volunteerId: '20260002',
        fullName: 'سارة محمود حسن',
        category: 'student',
        faculty: FACULTY_A,
      },
    });
    server.use(
      http.get(`${API_BASE}/opportunities/:id/applications`, () =>
        HttpResponse.json({ applications: [photoApplicant, plainApplicant], readOnly: true })
      )
    );
    const modalView = renderWithProviders(
      <ApplicantsModal
        isOpen
        opportunityId="opp-1"
        opportunityTitle="فرصة تجريبية"
        isClosed={false}
        onClose={() => {}}
      />,
      buildUser({ role: 'admin', faculty: null, registration: null })
    );

    await screen.findByText('سارة محمود حسن');
    await waitFor(() => {
      expect(avatarIdentityIn(rowOf('أحمد محمد السيد'), 'أحمد محمد السيد').img).not.toBeNull();
    });
    const plain = avatarIdentityIn(rowOf('سارة محمود حسن'), 'سارة محمود حسن');
    expect(plain.img).toBeNull();
    expect(plain.initials).toBe(getAvatarIdentity('سارة محمود حسن').initials);
    modalView.unmount();

    // Live attendees: a photo attendee and an account-less attendee (no user
    // account → userPhotoUrl null → name-initials only, data-model §4.3).
    const photoAttendee = buildApplicationRow({
      _id: 'app-3',
      attended: true,
      userHasPhoto: true,
      userPhotoVersion: 1,
      userPhotoUrl: '/api/users/user-vol-1/photo?v=1',
    });
    const accountLessAttendee = buildApplicationRow({
      _id: 'app-4',
      user: '',
      volunteer: {
        volunteerId: '20260003',
        fullName: 'خالد وليد عمر',
        category: 'student',
        faculty: FACULTY_A,
      },
    });
    render(
      <LiveAttendeesTable
        counters={{ accepted: 2, checkedIn: 1, notArrived: 1 }}
        attendees={[photoAttendee, accountLessAttendee]}
        isClosed={false}
        busyApplicationId={null}
        onToggleManual={() => {}}
      />
    );
    await waitFor(() => {
      expect(avatarIdentityIn(rowOf('أحمد محمد السيد'), 'أحمد محمد السيد').img).not.toBeNull();
    });
    const accountLess = avatarIdentityIn(rowOf('خالد وليد عمر'), 'خالد وليد عمر');
    expect(accountLess.img).toBeNull();
    expect(accountLess.initials).toBe(getAvatarIdentity('خالد وليد عمر').initials);
  });
});

// ── T054: Q3-B cross-faculty photo visibility ───────────────────────────────

describe('Q3-B cross-faculty visibility (T054)', () => {
  it('a_dean_sees_another_faculty_students_real_photo_in_applicants_while_his_volunteers_list_stays_scoped', async () => {
    const dean = buildUser({ role: 'dean', faculty: FACULTY_A, registration: null });
    const crossFacultyApplicant = buildApplicationRow({
      faculty: FACULTY_B,
      volunteer: {
        volunteerId: '20260009',
        fullName: 'منى خالد إبراهيم',
        category: 'student',
        faculty: FACULTY_B,
      },
      user: 'user-cross-1',
      userHasPhoto: true,
      userPhotoVersion: 4,
      userPhotoUrl: '/api/users/user-cross-1/photo?v=4',
    });
    server.use(
      http.get(`${API_BASE}/opportunities/:id/applications`, () =>
        HttpResponse.json({ applications: [crossFacultyApplicant], readOnly: true })
      )
    );
    const modalView = renderWithProviders(
      <ApplicantsModal
        isOpen
        opportunityId="opp-1"
        opportunityTitle="فرصة لكل الكليات"
        isClosed={false}
        onClose={() => {}}
      />,
      dean
    );

    await screen.findByText('منى خالد إبراهيم');
    // The REAL photo renders for the dean — not initials (FR-015, Q3-B).
    await waitFor(() => {
      expect(avatarIdentityIn(rowOf('منى خالد إبراهيم'), 'منى خالد إبراهيم').img).not.toBeNull();
    });
    modalView.unmount();

    // The same dean's Volunteers list stays faculty-scoped: the server returns
    // only his faculty's volunteers and the cross-faculty student is absent —
    // visibility widened, membership unchanged.
    const ownVolunteer = buildVolunteerRow({ fullName: 'طالب كلية الدين' });
    server.use(volunteersHandler([ownVolunteer]));
    const listView = renderAppAt('/volunteers', dean);
    await screen.findByText('طالب كلية الدين');
    expect(screen.queryByText('منى خالد إبراهيم')).toBeNull();
    listView.unmount();
  });
});

// ── T055: moderation UI ─────────────────────────────────────────────────────

describe('Moderation UI (T055)', () => {
  function buildManagedUsers(): AuthUser[] {
    return [
      buildUser({
        id: 'dean-1',
        fullName: 'عميد كلية الطب',
        email: 'dean@mnu.edu.eg',
        role: 'dean',
        registration: null,
        hasPhoto: true,
        photoVersion: 2,
        photoUrl: '/api/users/dean-1/photo?v=2',
      }),
      buildUser({
        id: 'admin-2',
        fullName: 'مسؤول نظام آخر',
        email: 'admin2@mnu.edu.eg',
        role: 'admin',
        faculty: null,
        registration: null,
        hasPhoto: true,
        photoVersion: 5,
        photoUrl: '/api/users/admin-2/photo?v=5',
      }),
      buildUser({
        id: 'student-9',
        fullName: 'طالب مجتهد نشيط',
        email: 'student9@mnu.edu.eg',
        role: 'student',
        hasPhoto: true,
        photoVersion: 1,
        photoUrl: '/api/users/student-9/photo?v=1',
      }),
    ];
  }

  it('offers_removal_on_dean_admin_and_student_rows_and_a_confirmed_removal_sends_the_version_and_flips_to_initials', async () => {
    const clicker = userEvent.setup();
    const store = makeModerationStore(buildManagedUsers());
    server.use(...moderationHandlers(store));
    renderAppAt('/deans', buildUser({ role: 'admin', faculty: null, registration: null }));

    await screen.findByText('عميد كلية الطب');
    // The action is offered on every role's row — dean, admin, and student
    // alike (C2: staff photos are reachable, not only students').
    for (const name of ['عميد كلية الطب', 'مسؤول نظام آخر', 'طالب مجتهد نشيط']) {
      expect(
        within(rowOf(name)).getByRole('button', {
          name: `${AR.profilePhoto.moderationRemove} ${name}`,
        })
      ).toBeInTheDocument();
    }

    const deanRow = rowOf('عميد كلية الطب');
    await waitFor(() => {
      expect(avatarIdentityIn(deanRow, 'عميد كلية الطب').img).not.toBeNull();
    });

    await clicker.click(
      within(deanRow).getByRole('button', {
        name: `${AR.profilePhoto.moderationRemove} عميد كلية الطب`,
      })
    );
    expect(await screen.findByText(AR.profilePhoto.moderationBody)).toBeInTheDocument();
    await clicker.click(
      screen.getByRole('button', { name: AR.profilePhoto.moderationRemove })
    );

    await waitFor(() => {
      expect(store.deleteCalls).toHaveLength(1);
    });
    expect(store.deleteCalls[0].id).toBe('dean-1');
    expect(store.deleteCalls[0].body.expectedPhotoVersion).toBe(2);

    // The row flips to initials immediately; no photo is rendered anymore.
    await waitFor(() => {
      const identity = avatarIdentityIn(rowOf('عميد كلية الطب'), 'عميد كلية الطب');
      expect(identity.img).toBeNull();
      expect(identity.initials).toBe(getAvatarIdentity('عميد كلية الطب').initials);
    });
    expect(
      within(rowOf('عميد كلية الطب')).queryByRole('button', {
        name: `${AR.profilePhoto.moderationRemove} عميد كلية الطب`,
      })
    ).toBeNull();
  });

  it('a_409_shows_the_conflict_message_and_leaves_the_newer_photo_rendered', async () => {
    const clicker = userEvent.setup();
    const store = makeModerationStore(buildManagedUsers());
    store.conflictIds.add('dean-1');
    server.use(...moderationHandlers(store));
    renderAppAt('/deans', buildUser({ role: 'admin', faculty: null, registration: null }));

    await screen.findByText('عميد كلية الطب');
    const deanRow = rowOf('عميد كلية الطب');
    await waitFor(() => {
      expect(avatarIdentityIn(deanRow, 'عميد كلية الطب').img).not.toBeNull();
    });

    await clicker.click(
      within(deanRow).getByRole('button', {
        name: `${AR.profilePhoto.moderationRemove} عميد كلية الطب`,
      })
    );
    await screen.findByText(AR.profilePhoto.moderationBody);
    await clicker.click(
      screen.getByRole('button', { name: AR.profilePhoto.moderationRemove })
    );

    // The conflict is explained, success is NOT claimed, and after the row
    // refresh the newer photo (v=3) is still rendered.
    expect(await screen.findByText(AR.profilePhoto.moderationConflict)).toBeInTheDocument();
    expect(screen.queryByText(AR.profilePhoto.moderationSuccess)).toBeNull();
    await waitFor(() => {
      expect(avatarIdentityIn(rowOf('عميد كلية الطب'), 'عميد كلية الطب').img).not.toBeNull();
    });
    expect(store.users.find((entry) => entry.id === 'dean-1')?.photoVersion).toBe(3);
  });

  it('moderation_from_the_volunteers_list_and_profile_surfaces_uses_the_same_contract_t051', async () => {
    const clicker = userEvent.setup();
    const store = makeModerationStore([]);
    const photoVolunteer = buildVolunteerRow({
      hasPhoto: true,
      photoVersion: 7,
      photoUrl: '/api/users/user-vol-1/photo?v=7',
    });
    let profileVolunteer = { ...photoVolunteer };
    server.use(
      volunteersHandler([photoVolunteer]),
      http.get(`${API_BASE}/volunteers/:volunteerId`, () =>
        HttpResponse.json({ volunteer: profileVolunteer, activities: [], certificateHours: 30 })
      ),
      http.delete(`${API_BASE}/users/:id/photo`, async ({ request, params }) => {
        const body = (await request.json()) as { expectedPhotoVersion?: unknown };
        store.deleteCalls.push({ id: String(params.id), body });
        profileVolunteer = {
          ...profileVolunteer,
          hasPhoto: false,
          photoUrl: null,
          avatarSrc: null,
          avatarThumbSrc: null,
          photoVersion: (profileVolunteer.photoVersion ?? 0) + 1,
        };
        return HttpResponse.json({ message: 'تمت إزالة الصورة الشخصية' });
      })
    );
    const admin = buildUser({
      role: 'admin',
      fullName: 'مشرف المنصة الرئيسي',
      faculty: null,
      registration: null,
    });
    const listView = renderAppAt('/volunteers', admin);
    await screen.findByText('أحمد محمد السيد');
    await clicker.click(
      within(rowOf('أحمد محمد السيد')).getByRole('button', {
        name: `${AR.profilePhoto.moderationRemove} أحمد محمد السيد`,
      })
    );
    await screen.findByText(AR.profilePhoto.moderationBody);
    await clicker.click(
      screen.getByRole('button', { name: AR.profilePhoto.moderationRemove })
    );
    await waitFor(() => {
      expect(store.deleteCalls).toHaveLength(1);
      expect(store.deleteCalls[0].body.expectedPhotoVersion).toBe(7);
      expect(
        avatarIdentityIn(rowOf('أحمد محمد السيد'), 'أحمد محمد السيد').img
      ).toBeNull();
    });
    listView.unmount();

    // The volunteer profile surface offers the same action with the same flow
    // (the profile fixture is reset to a fresh photo for this surface).
    profileVolunteer = { ...photoVolunteer };
    const profileView = renderAppAt('/volunteers/20260001', admin);
    const profileModeration = await screen.findByRole('button', {
      name: `${AR.profilePhoto.moderationRemove} أحمد محمد السيد`,
    });
    await clicker.click(profileModeration);
    await screen.findByText(AR.profilePhoto.moderationBody);
    await clicker.click(
      screen.getByRole('button', { name: AR.profilePhoto.moderationRemove })
    );
    await waitFor(() => {
      expect(store.deleteCalls).toHaveLength(2);
    });
    profileView.unmount();
  });

  it('dean_and_student_users_never_see_any_moderation_action', async () => {
    const photoVolunteer = buildVolunteerRow({
      hasPhoto: true,
      photoVersion: 2,
      photoUrl: '/api/users/user-vol-1/photo?v=2',
    });
    server.use(volunteersHandler([photoVolunteer]));

    // Dean on the Volunteers list: avatars render, moderation does not.
    const deanView = renderAppAt(
      '/volunteers',
      buildUser({ role: 'dean', fullName: 'عميد الاختبار الحالي', registration: null })
    );
    await screen.findByText('أحمد محمد السيد');
    expect(
      screen.queryByRole('button', {
        name: `${AR.profilePhoto.moderationRemove} أحمد محمد السيد`,
      })
    ).toBeNull();
    deanView.unmount();

    // Student facing the same table component: no moderation action either.
    renderWithProviders(
      <MemoryRouter>
        <VolunteersTable
          volunteers={[photoVolunteer]}
          loading={false}
          total={1}
          page={1}
          pages={1}
          onPageChange={() => {}}
          onEdit={() => {}}
          onDelete={() => {}}
        />
      </MemoryRouter>,
      buildUser({ role: 'student' })
    );
    await screen.findByText('أحمد محمد السيد');
    expect(
      screen.queryByRole('button', {
        name: `${AR.profilePhoto.moderationRemove} أحمد محمد السيد`,
      })
    ).toBeNull();
  });
});

// ── T056: payload hygiene ───────────────────────────────────────────────────

describe('Payload hygiene (T056)', () => {
  it('no_list_or_session_fixture_inlines_photo_bytes_and_every_reference_is_versioned', () => {
    const fixtures: Record<string, unknown> = {
      session: buildUser({
        hasPhoto: true,
        photoVersion: 3,
        photoUrl: '/api/users/user-1/photo?v=3',
      }),
      usersList: {
        users: [
          buildUser({
            id: 'dean-1',
            role: 'dean',
            registration: null,
            hasPhoto: true,
            photoVersion: 2,
            photoUrl: '/api/users/dean-1/photo?v=2',
          }),
          buildUser({ id: 'student-1' }),
        ],
      },
      volunteersList: {
        volunteers: [
          buildVolunteerRow({
            hasPhoto: true,
            photoVersion: 2,
            photoUrl: '/api/users/user-vol-1/photo?v=2',
          }),
          buildVolunteerRow({ volunteerId: '20260002' }),
        ],
      },
      applicants: {
        applications: [
          buildApplicationRow({
            userHasPhoto: true,
            userPhotoVersion: 1,
            userPhotoUrl: '/api/users/user-vol-1/photo?v=1',
          }),
        ],
      },
      liveAttendees: {
        attendees: [buildApplicationRow({ userPhotoUrl: null, userHasPhoto: false })],
      },
    };

    for (const [label, fixture] of Object.entries(fixtures)) {
      const serialized = JSON.stringify(fixture);
      expect(serialized, label).not.toContain('data:image');
      expect(serialized, label).not.toContain('"photo":');
      const references = serialized.match(/\/api\/users\/[^"\\]+/g) ?? [];
      for (const reference of references) {
        // Every reference is version-bound: either the plain ?v= form or a
        // signed ?t= capability URL (photo-loading fix).
        expect(reference, `${label}: ${reference}`).toMatch(
          /\/photo(\/thumb)?\?(v=\d+|t=test-token-)/
        );
      }
    }

    // The photo-bearing fixtures really do carry references (the scan above
    // is not vacuously passing on empty payloads).
    expect(JSON.stringify(fixtures.session)).toContain('?v=3');
    expect(JSON.stringify(fixtures.usersList)).toContain('?v=2');
    expect(JSON.stringify(fixtures.volunteersList)).toContain('?v=2');
    expect(JSON.stringify(fixtures.applicants)).toContain('?v=1');
    // …and the signed render URLs ride along in the same payloads.
    expect(JSON.stringify(fixtures.session)).toContain('?t=test-token-user-1-v3');
    expect(JSON.stringify(fixtures.applicants)).toContain(
      '?t=test-token-user-vol-1-v1'
    );
  });
});
