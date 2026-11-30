import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import { setStoredToken } from '../api/client';
import { NewsCard } from '../components/news/NewsCard';
import { getNavLinks } from '../components/navLinks';
import { AR } from '../constants/ar';
import { FACULTIES } from '../constants/enums';
import { clearNewsPhotoCache, loadNewsPhotoObjectUrl } from '../hooks/useNews';
import type {
  AuthUser,
  NewsDetailDTO,
  NewsFetchPreviewDTO,
  NewsListItemDTO,
  StudentDashboardSummary,
} from '../types';
import { formatDateAr } from '../utils/format';

// The form's photo upload is exercised through a deterministic stand-in for
// the canvas downscale helper (jsdom has no canvas image pipeline); the
// returned data URL is the "new photo" the payload assertions look for.
const REPLACED_PHOTO_DATA_URL = 'data:image/jpeg;base64,cmVwbGFjZWQtcGhvdG8=';
vi.mock('../utils/imageFile', () => ({
  MAX_CUSTOM_COVER_LENGTH: 1_400_000,
  downscaleImageFileToDataUrl: async () => REPLACED_PHOTO_DATA_URL,
}));

const API_BASE = 'http://localhost:5000/api';
const FACULTY_A = FACULTIES[0];
const TOKEN = 'news-test-token';

// ── Fixtures ────────────────────────────────────────────────────────────────

function buildUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'user-1',
    email: 'user@mnu.edu.eg',
    fullName: 'مستخدم تجريبي',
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
    hasPhoto: false,
    photoVersion: 0,
    photoRemovedNoticeAt: null,
    ...overrides,
  };
}

function buildSummary(): StudentDashboardSummary {
  return {
    volunteer: {
      _id: 'volunteer-1',
      volunteerId: '20260001',
      fullName: 'مستخدم تجريبي',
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

function buildListItem(overrides: Partial<NewsListItemDTO> = {}): NewsListItemDTO {
  const id = overrides._id ?? 'news-1';
  return {
    _id: id,
    title: 'خبر تطوعي جديد',
    summary: 'ملخص قصير للخبر يظهر على البطاقة',
    date: '2026-11-19T12:00:00.000Z',
    sourceUrl: '',
    isExcerpt: false,
    photoUrl: `/api/news/${id}/photo`,
    photoThumbUrl: `/api/news/${id}/photo/thumb`,
    isNewest: false,
    ...overrides,
  };
}

function buildDetail(overrides: Partial<NewsDetailDTO> = {}): NewsDetailDTO {
  const id = overrides._id ?? 'news-1';
  return {
    _id: id,
    title: 'خبر تطوعي جديد',
    summary: 'ملخص قصير للخبر',
    body: 'نص الخبر الكامل يظهر في صفحة التفاصيل',
    date: '2026-11-19T12:00:00.000Z',
    sourceUrl: '',
    isExcerpt: false,
    photoUrl: `/api/news/${id}/photo`,
    createdAt: '2026-11-19T12:00:00.000Z',
    updatedAt: '2026-11-19T12:00:00.000Z',
    ...overrides,
  };
}

// ── Mutable fake-server state ───────────────────────────────────────────────

let activeUser: AuthUser | null = null;
let listItems: NewsListItemDTO[] = [];
let detailsById = new Map<string, NewsDetailDTO>();
let photoEtagById = new Map<string, string>();
let photoRequests: { id: string; authorization: string | null; ifNoneMatch: string | null }[] = [];
let thumbRequests: { id: string; authorization: string | null; ifNoneMatch: string | null }[] = [];
let listRequests: { cursor: string | null; limit: string | null }[] = [];
let pendingRegistrations = 0;
// N-3 admin mutation state
let createRequests: Record<string, unknown>[] = [];
let patchRequests: { id: string; body: Record<string, unknown> }[] = [];
let deleteRequests: string[] = [];
let sourceExistsRequests: { url: string | null; excludeId: string | null }[] = [];
let fetchPreviewRequests: string[] = [];
let fetchPreviewFixture: NewsFetchPreviewDTO | null = null;
let fetchPreviewError: { status: number; message: string; code: string } | null = null;

const server = setupServer(
  http.get(`${API_BASE}/auth/me`, () => {
    if (!activeUser) {
      return HttpResponse.json({ message: 'جلسة الدخول غير صالحة' }, { status: 401 });
    }
    return HttpResponse.json({ user: activeUser });
  }),
  http.get(`${API_BASE}/notifications`, () =>
    HttpResponse.json({ notifications: [], unreadCount: 0 })
  ),
  http.get(`${API_BASE}/registrations`, () =>
    HttpResponse.json({ registrations: [], total: pendingRegistrations })
  ),
  http.get(`${API_BASE}/stats/me`, () => HttpResponse.json(buildSummary())),
  http.get(`${API_BASE}/opportunities`, () => HttpResponse.json({ opportunities: [] })),
  http.get(`${API_BASE}/news`, ({ request }) => {
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get('limit') ?? '50');
    const cursor = url.searchParams.get('cursor');
    listRequests.push({ cursor, limit: url.searchParams.get('limit') });
    const offset = cursor ? Number(cursor) : 0;
    const page = listItems.slice(offset, offset + limit);
    const nextCursor = offset + limit < listItems.length ? String(offset + limit) : null;
    return HttpResponse.json({ news: page, nextCursor, total: listItems.length });
  }),
  http.get(`${API_BASE}/news/source-exists`, ({ request }) => {
    const url = new URL(request.url);
    const target = url.searchParams.get('url');
    const excludeId = url.searchParams.get('excludeId');
    sourceExistsRequests.push({ url: target, excludeId });
    const match = listItems.find((item) => item.sourceUrl === target && item._id !== excludeId);
    return HttpResponse.json(
      match ? { exists: true, existingId: match._id } : { exists: false }
    );
  }),
  http.post(`${API_BASE}/news/fetch-preview`, async ({ request }) => {
    const body = (await request.json()) as { url: string };
    fetchPreviewRequests.push(body.url);
    if (fetchPreviewError) {
      return HttpResponse.json(
        { message: fetchPreviewError.message, code: fetchPreviewError.code },
        { status: fetchPreviewError.status }
      );
    }
    return HttpResponse.json({ preview: fetchPreviewFixture });
  }),
  http.post(`${API_BASE}/news`, async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    createRequests.push(body);
    return HttpResponse.json(
      {
        news: {
          _id: 'news-created',
          title: body.title,
          summary: body.summary,
          body: body.body,
          date: '2026-11-19T12:00:00.000Z',
          sourceUrl: body.sourceUrl ?? '',
          isExcerpt: body.isExcerpt ?? false,
          photoUrl: '/api/news/news-created/photo',
          createdAt: '2026-11-19T12:00:00.000Z',
          updatedAt: '2026-11-19T12:00:00.000Z',
          createdBy: 'user-1',
          duplicateSource: false,
        },
      },
      { status: 201 }
    );
  }),
  http.patch(`${API_BASE}/news/:id`, async ({ request, params }) => {
    const body = (await request.json()) as Record<string, unknown>;
    const id = String(params.id);
    patchRequests.push({ id, body });
    const existing = detailsById.get(id);
    return HttpResponse.json({
      news: {
        ...(existing ?? buildDetail({ _id: id })),
        ...body,
        photoUrl: `/api/news/${id}/photo`,
        createdBy: 'user-1',
        duplicateSource: false,
      },
    });
  }),
  http.delete(`${API_BASE}/news/:id`, ({ params }) => {
    const id = String(params.id);
    deleteRequests.push(id);
    listItems = listItems.filter((item) => item._id !== id);
    detailsById.delete(id);
    return HttpResponse.json({ message: 'تم حذف الخبر بنجاح' });
  }),
  http.get(`${API_BASE}/news/:id/photo`, ({ request, params }) => {
    const id = String(params.id);
    const etag = photoEtagById.get(id);
    photoRequests.push({
      id,
      authorization: request.headers.get('authorization'),
      ifNoneMatch: request.headers.get('if-none-match'),
    });
    if (!etag) {
      return HttpResponse.json({ message: 'غير موجود' }, { status: 404 });
    }
    if (request.headers.get('if-none-match') === etag) {
      return new HttpResponse(null, { status: 304, headers: { ETag: etag } });
    }
    return new HttpResponse(new Uint8Array([137, 80, 78, 71]), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg', ETag: etag },
    });
  }),
  http.get(`${API_BASE}/news/:id/photo/thumb`, ({ request, params }) => {
    const id = String(params.id);
    thumbRequests.push({
      id,
      authorization: request.headers.get('authorization'),
      ifNoneMatch: request.headers.get('if-none-match'),
    });
    if (!photoEtagById.has(id)) {
      return HttpResponse.json({ message: 'غير موجود' }, { status: 404 });
    }
    const etag = `"etag-${id}-thumb"`;
    if (request.headers.get('if-none-match') === etag) {
      return new HttpResponse(null, { status: 304, headers: { ETag: etag } });
    }
    return new HttpResponse(new Uint8Array([137, 80, 78, 71]), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg', ETag: etag },
    });
  }),
  http.get(`${API_BASE}/news/:id`, ({ params }) => {
    const detail = detailsById.get(String(params.id));
    if (!detail) {
      return HttpResponse.json({ message: 'الخبر غير موجود' }, { status: 404 });
    }
    return HttpResponse.json({ news: detail });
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
  clearNewsPhotoCache();
  localStorage.clear();
  activeUser = null;
  listItems = [];
  detailsById = new Map();
  photoEtagById = new Map();
  photoRequests = [];
  thumbRequests = [];
  listRequests = [];
  pendingRegistrations = 0;
  createRequests = [];
  patchRequests = [];
  deleteRequests = [];
  sourceExistsRequests = [];
  fetchPreviewRequests = [];
  fetchPreviewFixture = null;
  fetchPreviewError = null;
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

function seedItems(items: NewsListItemDTO[]) {
  listItems = items;
  for (const item of items) {
    photoEtagById.set(item._id, `"etag-${item._id}"`);
    detailsById.set(item._id, buildDetail({ _id: item._id, title: item.title }));
  }
}

async function getDock(): Promise<HTMLElement> {
  return screen.findByRole('navigation', { name: AR.nav.bottomNav });
}

// ── T045: listing rendering ─────────────────────────────────────────────────

describe('News listing (T045)', () => {
  it('renders_cards_newest_first_with_photo_date_title_summary_and_one_newest_marker', async () => {
    seedItems([
      buildListItem({ _id: 'news-1', title: 'الخبر الأحدث', isNewest: true }),
      buildListItem({
        _id: 'news-2',
        title: 'خبر أقدم',
        date: '2026-11-15T12:00:00.000Z',
      }),
    ]);
    renderAppAt('/news', buildUser());

    expect(await screen.findByText('الخبر الأحدث')).toBeInTheDocument();
    expect(screen.getByText('خبر أقدم')).toBeInTheDocument();
    expect(screen.getAllByText(AR.news.newestBadge)).toHaveLength(1);
    expect(screen.getAllByText(formatDateAr('2026-11-19T12:00:00.000Z')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('ملخص قصير للخبر يظهر على البطاقة').length).toBeGreaterThan(0);

    // The whole card is a single link to the detail page.
    const cardLinks = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('href') === '/news/news-1');
    expect(cardLinks).toHaveLength(1);
    const photo = await within(cardLinks[0]).findByRole('img', { name: 'الخبر الأحدث' });
    expect(photo.getAttribute('src')).toMatch(/^blob:mock-/);
  });

  it('shows_the_arabic_empty_state_when_total_is_zero', async () => {
    seedItems([]);
    renderAppAt('/news', buildUser());

    expect(await screen.findByText(AR.news.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(AR.news.emptyText)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: AR.news.loadMore })).not.toBeInTheDocument();
  });

  it('renders_a_stored_script_payload_in_a_title_as_inert_plain_text', async () => {
    const payload = '<script>alert(1)</script>';
    seedItems([buildListItem({ _id: 'news-xss', title: payload })]);
    const { container } = renderAppAt('/news', buildUser());

    expect(await screen.findByText(payload)).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
  });
});

// ── T046: cursor pagination beyond 50 items ─────────────────────────────────

describe('News cursor pagination (T046)', () => {
  it('loads_one_page_per_activation_until_every_item_is_reachable', async () => {
    const items = Array.from({ length: 55 }, (_, index) =>
      buildListItem({
        _id: `news-${index + 1}`,
        title: `خبر رقم ${index + 1}`,
        isNewest: index === 54,
      })
    );
    seedItems(items);
    const user = userEvent.setup();
    renderAppAt('/news', buildUser());

    expect(await screen.findByText('خبر رقم 1')).toBeInTheDocument();
    expect(screen.queryByText('خبر رقم 55')).not.toBeInTheDocument();
    // The global newest sits on page 2: no marker is rendered yet.
    expect(screen.queryByText(AR.news.newestBadge)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: AR.news.loadMore }));

    expect(await screen.findByText('خبر رقم 55')).toBeInTheDocument();
    expect(screen.getAllByText(AR.news.newestBadge)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: AR.news.loadMore })).not.toBeInTheDocument();
    expect(screen.getByText(AR.news.endOfList)).toBeInTheDocument();
    // Exactly two list requests: the first page, then one cursor page.
    expect(listRequests).toHaveLength(2);
    expect(listRequests[1].cursor).toBe('50');
  });
});

// ── T047: the real blob photo mechanism ─────────────────────────────────────

describe('News photo blob mechanism (T047)', () => {
  it('loads_the_card_photo_through_the_authenticated_client_as_a_blob_object_url', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    setStoredToken(TOKEN);
    render(
      <MemoryRouter>
        <NewsCard item={listItems[0]} />
      </MemoryRouter>
    );

    const photo = await screen.findByRole('img', { name: 'خبر تطوعي جديد' });
    expect(photo.getAttribute('src')).toMatch(/^blob:mock-/);
    // Part D: the card loads the THUMBNAIL variant through the same
    // authenticated blob mechanism — never the full-size photo.
    const request = thumbRequests.find((entry) => entry.id === 'news-1');
    expect(request?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(photoRequests.find((entry) => entry.id === 'news-1')).toBeUndefined();
  });

  it('revalidates_with_if_none_match_and_a_304_reuses_the_cached_object_url', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    setStoredToken(TOKEN);
    const first = render(
      <MemoryRouter>
        <NewsCard item={listItems[0]} />
      </MemoryRouter>
    );
    const firstPhoto = await screen.findByRole('img', { name: 'خبر تطوعي جديد' });
    const firstUrl = firstPhoto.getAttribute('src');
    const createdAfterFirst = createdObjectUrls.length;
    first.unmount();
    // Unmounting must NOT revoke while the entry is cached.
    expect(revokedObjectUrls).not.toContain(firstUrl);

    render(
      <MemoryRouter>
        <NewsCard item={listItems[0]} />
      </MemoryRouter>
    );
    const secondPhoto = await screen.findByRole('img', { name: 'خبر تطوعي جديد' });
    expect(secondPhoto.getAttribute('src')).toBe(firstUrl);
    // The card's URL is the thumbnail variant (Part D), so the revalidation
    // lands on the thumb endpoint with the thumb ETag.
    const revalidation = thumbRequests.filter((entry) => entry.id === 'news-1').at(-1);
    expect(revalidation?.ifNoneMatch).toBe('"etag-news-1-thumb"');
    expect(createdObjectUrls.length).toBe(createdAfterFirst);
  });

  it('replaces_the_cached_photo_on_a_200_revalidation_and_revokes_the_old_url', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    setStoredToken(TOKEN);
    const firstUrl = await loadNewsPhotoObjectUrl('/api/news/news-1/photo');
    expect(firstUrl).toMatch(/^blob:mock-/);

    photoEtagById.set('news-1', '"etag-news-1-v2"');
    const secondUrl = await loadNewsPhotoObjectUrl('/api/news/news-1/photo');
    expect(secondUrl).toMatch(/^blob:mock-/);
    expect(secondUrl).not.toBe(firstUrl);
    expect(revokedObjectUrls).toContain(firstUrl);
  });

  it('evicts_the_least_recently_used_entry_beyond_150_and_revokes_its_url', async () => {
    setStoredToken(TOKEN);
    const urls: string[] = [];
    for (let index = 1; index <= 151; index += 1) {
      photoEtagById.set(`evict-${index}`, `"etag-evict-${index}"`);
      const url = await loadNewsPhotoObjectUrl(`/api/news/evict-${index}/photo`);
      expect(url).toMatch(/^blob:mock-/);
      urls.push(url as string);
    }
    expect(revokedObjectUrls).toContain(urls[0]);
    expect(revokedObjectUrls).not.toContain(urls[150]);
  });

  it('loads_the_detail_page_photo_through_the_same_blob_cache', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    renderAppAt('/news/news-1', buildUser());

    const photo = await screen.findByRole('img', { name: 'خبر تطوعي جديد' });
    expect(photo.getAttribute('src')).toMatch(/^blob:mock-/);
    expect(photoRequests.some((entry) => entry.id === 'news-1')).toBe(true);
  });
});

describe('News card hover interaction', () => {
  it('carries_the_lift_photo_zoom_and_arrow_nudge_but_no_gold_title', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    setStoredToken(TOKEN);
    render(
      <MemoryRouter>
        <NewsCard item={listItems[0]} />
      </MemoryRouter>
    );

    const photo = await screen.findByRole('img', { name: 'خبر تطوعي جديد' });
    const card = photo.closest('a');
    expect(card).not.toBeNull();
    // Lift + deeper shadow (the .news-card rule in index.css, at the same
    // cascade level as .glass-card), gated under motion-safe so reduced
    // motion disables the movement, with focus-visible mirroring hover.
    expect(card?.className).toContain('news-card');
    expect(card?.className).toContain('motion-safe:hover:-translate-y-[3px]');
    expect(card?.className).toContain('motion-safe:focus-visible:-translate-y-[3px]');
    // Photo zooms gently inside its overflow-hidden frame.
    expect(photo.className).toContain('motion-safe:group-hover:scale-[1.04]');
    expect(photo.className).toContain('motion-safe:group-focus-visible:scale-[1.04]');
    expect(photo.parentElement?.className).toContain('overflow-hidden');
    // The «اقرأ الخبر» arrow still nudges on hover / focus-visible.
    const readMore = screen.getByText(AR.news.readMore);
    const arrow = readMore.querySelector('svg');
    expect(arrow?.getAttribute('class')).toContain('motion-safe:group-hover:-translate-x-0.5');
    expect(arrow?.getAttribute('class')).toContain(
      'motion-safe:group-focus-visible:-translate-x-0.5'
    );
    // The title keeps its normal colour: the gold hover/focus accent was
    // removed on the owner's word — no gold text class on the title at all.
    const title = screen.getByRole('heading', { name: 'خبر تطوعي جديد' });
    expect(title.className).toContain('text-slate-800');
    expect(title.className).not.toContain('text-mnu-gold');
  });
});

describe('Photo blob persistence across refreshes (Part D)', () => {
  // Minimal in-memory Cache API stand-in: the real one is feature-detected
  // by photoBlobCache, so installing this stub turns the persistent layer on.
  const fakeStore = new Map<string, Response>();
  // Keys resolve to absolute URLs exactly like the real Cache API — a
  // path-only key must NOT match an entry stored under its absolute form.
  const resolveKey = (key: string) => new URL(String(key), 'http://cache.invalid').href;
  const fakeCache = {
    match: async (key: string) => fakeStore.get(resolveKey(key))?.clone(),
    put: async (key: string, response: Response) => {
      fakeStore.set(resolveKey(key), response);
    },
    keys: async () => [...fakeStore.keys()] as unknown as Request[],
    delete: async (key: string) => fakeStore.delete(resolveKey(key)),
  };

  function installFakeCacheApi() {
    fakeStore.clear();
    (globalThis as { caches?: unknown }).caches = {
      open: async () => fakeCache,
    };
  }

  function uninstallFakeCacheApi() {
    delete (globalThis as { caches?: unknown }).caches;
    fakeStore.clear();
  }

  it('revalidates_the_persisted_blob_after_a_memory_clear_instead_of_redownloading', async () => {
    installFakeCacheApi();
    try {
      seedItems([buildListItem({ _id: 'news-1' })]);
      setStoredToken(TOKEN);
      const firstUrl = await loadNewsPhotoObjectUrl('/api/news/news-1/photo');
      expect(firstUrl).toMatch(/^blob:mock-/);
      expect(photoRequests.filter((entry) => entry.id === 'news-1')).toHaveLength(1);
      // The fire-and-forget persist lands in the Cache API store.
      await waitFor(() => expect(fakeStore.size).toBe(1));

      // Simulate a page refresh: the in-memory cache dies with the page,
      // the Cache API entry survives.
      clearNewsPhotoCache();
      photoRequests = [];
      const secondUrl = await loadNewsPhotoObjectUrl('/api/news/news-1/photo');
      expect(secondUrl).toMatch(/^blob:mock-/);
      const revalidation = photoRequests.filter((entry) => entry.id === 'news-1');
      expect(revalidation).toHaveLength(1);
      // The persisted ETag went out as If-None-Match → the server answers
      // 304 and NO photo body is downloaded again.
      expect(revalidation[0].ifNoneMatch).toBe('"etag-news-1"');
    } finally {
      uninstallFakeCacheApi();
    }
  });

  it('concurrent_calls_for_the_same_photo_share_one_network_fetch', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    setStoredToken(TOKEN);
    const [first, second] = await Promise.all([
      loadNewsPhotoObjectUrl('/api/news/news-1/photo'),
      loadNewsPhotoObjectUrl('/api/news/news-1/photo'),
    ]);
    expect(first).toBe(second);
    expect(photoRequests.filter((entry) => entry.id === 'news-1')).toHaveLength(1);
  });
});

// ── T048: detail page ───────────────────────────────────────────────────────

describe('News detail (T048)', () => {
  it('shows_the_excerpt_notice_under_the_header_and_before_the_body_with_a_facebook_source', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    detailsById.set(
      'news-1',
      buildDetail({
        _id: 'news-1',
        body: 'سطر أول من المقتطف\nسطر ثانٍ من المقتطف',
        isExcerpt: true,
        sourceUrl: 'https://www.facebook.com/share/p/1JSGmP8dew/',
      })
    );
    renderAppAt('/news/news-1', buildUser());

    const notice = await screen.findByText(AR.news.excerptNotice);
    const body = screen.getByText(/سطر أول من المقتطف/);
    expect(notice.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Line breaks are preserved (pre-line rendering of the raw text).
    expect(body.textContent).toContain('\n');
    expect(body.className).toContain('whitespace-pre-line');

    const source = screen.getByRole('link', { name: new RegExp('المصدر') });
    expect(source).toHaveAttribute('href', 'https://www.facebook.com/share/p/1JSGmP8dew/');
    expect(source).toHaveAttribute('target', '_blank');
    expect(source.textContent).toContain(AR.news.sourceFacebook);
  });

  it('omits_the_notice_without_excerpt_and_uses_the_generic_source_label_for_other_hosts', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    detailsById.set(
      'news-1',
      buildDetail({ _id: 'news-1', sourceUrl: 'https://example.com/post/1' })
    );
    renderAppAt('/news/news-1', buildUser());

    expect(await screen.findByText('نص الخبر الكامل يظهر في صفحة التفاصيل')).toBeInTheDocument();
    expect(screen.queryByText(AR.news.excerptNotice)).not.toBeInTheDocument();
    const source = screen.getByRole('link', { name: AR.news.sourceGeneric });
    expect(source).toHaveAttribute('href', 'https://example.com/post/1');
  });

  it('hides_the_source_line_when_no_source_is_recorded', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    renderAppAt('/news/news-1', buildUser());

    expect(await screen.findByText('نص الخبر الكامل يظهر في صفحة التفاصيل')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /المصدر/ })).not.toBeInTheDocument();
  });

  it('breaks_over_long_unbroken_strings_and_renders_markup_as_literal_text', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    const payload = '<img src=x onerror=alert(1)>';
    const longUrl = `https://example.com/${'a'.repeat(300)}`;
    detailsById.set('news-1', buildDetail({ _id: 'news-1', body: `${payload}\n${longUrl}` }));
    const { container } = renderAppAt('/news/news-1', buildUser());

    const body = await screen.findByText(new RegExp('onerror'));
    expect(body.textContent).toContain(payload);
    expect(body.className).toContain('[overflow-wrap:anywhere]');
    // Only the real photo <img> exists; the payload created none.
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('shows_the_arabic_not_found_state_on_404', async () => {
    renderAppAt('/news/does-not-exist', buildUser());

    expect(await screen.findByText(AR.news.notFoundTitle)).toBeInTheDocument();
    expect(screen.getByText(AR.news.notFoundText)).toBeInTheDocument();
  });
});

// ── T049: distinct error states with retry ──────────────────────────────────

describe('News error states (T049)', () => {
  it('shows_a_distinct_error_state_with_working_retry_on_a_listing_500', async () => {
    seedItems([buildListItem({ _id: 'news-1', title: 'خبر بعد إعادة المحاولة' })]);
    server.use(
      http.get(`${API_BASE}/news`, () =>
        HttpResponse.json({ message: 'خطأ في الخادم' }, { status: 500 })
      )
    );
    const user = userEvent.setup();
    renderAppAt('/news', buildUser());

    expect(await screen.findByText(AR.news.loadError)).toBeInTheDocument();
    expect(screen.queryByText(AR.news.emptyTitle)).not.toBeInTheDocument();

    server.use(
      http.get(`${API_BASE}/news`, () =>
        HttpResponse.json({ news: listItems, nextCursor: null, total: listItems.length })
      )
    );
    await user.click(screen.getByRole('button', { name: AR.common.retry }));
    expect(await screen.findByText('خبر بعد إعادة المحاولة')).toBeInTheDocument();
  });

  it('shows_a_distinct_error_state_with_retry_on_a_detail_500_separate_from_404', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    server.use(
      http.get(`${API_BASE}/news/:id`, () =>
        HttpResponse.json({ message: 'خطأ في الخادم' }, { status: 500 })
      )
    );
    renderAppAt('/news/news-1', buildUser());

    expect(await screen.findByText(AR.news.detailLoadError)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: AR.common.retry })).toBeInTheDocument();
    expect(screen.queryByText(AR.news.notFoundTitle)).not.toBeInTheDocument();
  });
});

// ── T050: home block ────────────────────────────────────────────────────────

describe('Home news block (T050)', () => {
  it('renders_at_most_three_compact_cards_with_a_view_all_link_and_no_marker', async () => {
    seedItems([
      buildListItem({ _id: 'news-1', title: 'خبر رئيسي ١', isNewest: true }),
      buildListItem({ _id: 'news-2', title: 'خبر رئيسي ٢' }),
      buildListItem({ _id: 'news-3', title: 'خبر رئيسي ٣' }),
      buildListItem({ _id: 'news-4', title: 'خبر رئيسي ٤' }),
    ]);
    renderAppAt('/home', buildUser());

    expect(await screen.findByText(AR.news.homeBlockTitle)).toBeInTheDocument();
    expect(screen.getByText('خبر رئيسي ١')).toBeInTheDocument();
    expect(screen.getByText('خبر رئيسي ٣')).toBeInTheDocument();
    expect(screen.queryByText('خبر رئيسي ٤')).not.toBeInTheDocument();
    expect(screen.queryByText(AR.news.newestBadge)).not.toBeInTheDocument();
    const viewAll = screen.getByRole('link', { name: new RegExp(AR.news.viewAll) });
    expect(viewAll).toHaveAttribute('href', '/news');
  });

  it('renders_nothing_when_the_list_is_empty_and_nothing_on_failure', async () => {
    seedItems([]);
    const first = renderAppAt('/home', buildUser());
    expect(await screen.findByText(new RegExp(AR.studentPortal.home.greeting))).toBeInTheDocument();
    await waitFor(() => {
      expect(listRequests.length).toBeGreaterThan(0);
    });
    expect(screen.queryByText(AR.news.homeBlockTitle)).not.toBeInTheDocument();
    first.unmount();

    server.use(
      http.get(`${API_BASE}/news`, () =>
        HttpResponse.json({ message: 'خطأ في الخادم' }, { status: 500 })
      )
    );
    renderAppAt('/home', buildUser());
    expect(await screen.findByText(new RegExp(AR.studentPortal.home.greeting))).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText(AR.news.homeBlockTitle)).not.toBeInTheDocument();
    });
  });
});

// ── T051 + nav contract: student dock & getNavLinks ─────────────────────────

describe('Navigation contract (T050/T051)', () => {
  it('getNavLinks_returns_the_news_link_last_for_every_role_and_admin_has_eight', () => {
    const admin = getNavLinks('admin');
    expect(admin).toHaveLength(8);
    expect(admin.at(-1)?.to).toBe('/news');
    expect(admin.at(-1)?.label).toBe(AR.nav.news);
    expect(admin.at(-1)?.end).toBe(false);

    const dean = getNavLinks('dean');
    expect(dean.at(-1)?.to).toBe('/news');

    const student = getNavLinks('student');
    expect(student.at(-1)?.to).toBe('/news');
  });

  it('student_dock_has_exactly_four_primaries_and_the_sheet_holds_dashboard_news_logout', async () => {
    seedItems([]);
    const user = userEvent.setup();
    renderAppAt('/home', buildUser());

    const dock = await getDock();
    for (const label of [
      AR.studentPortal.nav.home,
      AR.studentPortal.nav.opportunities,
      AR.studentPortal.nav.applications,
      AR.studentPortal.nav.profile,
    ]) {
      expect(within(dock).getByRole('link', { name: new RegExp(label) })).toBeInTheDocument();
    }
    // «الأخبار» is never a direct dock item; «لوحتي» moved into the sheet too.
    expect(within(dock).queryByRole('link', { name: new RegExp(AR.nav.news) })).not.toBeInTheDocument();
    expect(
      within(dock).queryByRole('link', { name: new RegExp(AR.studentPortal.nav.dashboard) })
    ).not.toBeInTheDocument();
    expect(within(dock).getByRole('button', { name: AR.nav.more })).toBeInTheDocument();

    await user.click(within(dock).getByRole('button', { name: AR.nav.more }));
    const dialog = await screen.findByRole('dialog', { name: AR.nav.more });
    expect(
      within(dialog).getByRole('link', { name: new RegExp(AR.studentPortal.nav.dashboard) })
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: new RegExp(AR.nav.news) })).toBeInTheDocument();
    // No certificates item exists in the student sheet (it is not a nav link).
    expect(within(dialog).queryByRole('link', { name: /شهاد/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: new RegExp(AR.nav.logout) })).toBeInTheDocument();

    // The sheet closes on navigate.
    await user.click(within(dialog).getByRole('link', { name: new RegExp(AR.nav.news) }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/news');
    });
    expect(screen.queryByRole('dialog', { name: AR.nav.more })).not.toBeInTheDocument();
  });

  it('marks_more_active_on_news_and_dashboard_but_never_over_a_primary', async () => {
    seedItems([]);
    const first = renderAppAt('/news', buildUser());
    let dock = await getDock();
    let moreButton = within(dock).getByRole('button', { name: AR.nav.more });
    expect(moreButton.className).toContain('bg-mnu-gold');
    expect(moreButton).toHaveAttribute('aria-current', 'page');
    for (const link of within(dock).getAllByRole('link')) {
      expect(link.className).not.toContain('bg-mnu-gold');
    }
    first.unmount();

    const second = renderAppAt('/me', buildUser());
    dock = await getDock();
    moreButton = within(dock).getByRole('button', { name: AR.nav.more });
    expect(moreButton.className).toContain('bg-mnu-gold');
    second.unmount();

    renderAppAt('/me/profile', buildUser());
    dock = await getDock();
    const profileLink = within(dock).getByRole('link', {
      name: new RegExp(AR.studentPortal.nav.profile),
    });
    expect(profileLink.className).toContain('bg-mnu-gold');
    moreButton = within(dock).getByRole('button', { name: AR.nav.more });
    expect(moreButton.className).not.toContain('bg-mnu-gold');
    expect(moreButton).not.toHaveAttribute('aria-current');
  });
});

// ── T052: staff dock regression ─────────────────────────────────────────────

describe('Staff dock regression (T052)', () => {
  it('keeps_staff_primaries_sheet_contents_and_the_approvals_badge_unchanged', async () => {
    seedItems([]);
    pendingRegistrations = 2;
    const user = userEvent.setup();
    renderAppAt(
      '/approvals',
      buildUser({ role: 'admin', faculty: null, volunteer: null, registration: null })
    );

    const dock = await getDock();
    for (const label of [AR.nav.dashboard, AR.nav.volunteers, AR.nav.opportunities, AR.nav.approvals]) {
      expect(await within(dock).findByRole('link', { name: new RegExp(label) })).toBeInTheDocument();
    }
    const approvalsLink = within(dock).getByRole('link', { name: new RegExp(AR.nav.approvals) });
    expect(await within(approvalsLink).findByText('٢')).toBeInTheDocument();

    await user.click(within(dock).getByRole('button', { name: AR.nav.more }));
    const dialog = await screen.findByRole('dialog', { name: AR.nav.more });
    for (const label of [AR.nav.deans, AR.nav.importExport, AR.nav.activities, AR.nav.news]) {
      expect(within(dialog).getByRole('link', { name: new RegExp(label) })).toBeInTheDocument();
    }
    expect(within(dialog).getByRole('button', { name: new RegExp(AR.nav.logout) })).toBeInTheDocument();
  });

  it('marks_more_active_and_highlights_the_sheet_row_on_a_staff_overflow_route', async () => {
    seedItems([]);
    const user = userEvent.setup();
    renderAppAt(
      '/activities',
      buildUser({ role: 'admin', faculty: null, volunteer: null, registration: null })
    );

    const dock = await getDock();
    const moreButton = within(dock).getByRole('button', { name: AR.nav.more });
    expect(moreButton.className).toContain('bg-mnu-gold');

    await user.click(moreButton);
    const dialog = await screen.findByRole('dialog', { name: AR.nav.more });
    const activitiesRow = within(dialog).getByRole('link', { name: new RegExp(AR.nav.activities) });
    expect(activitiesRow).toHaveAttribute('aria-current', 'page');
    expect(activitiesRow.className).toContain('bg-mnu-50');
  });
});

// ── Phase N-3 helpers ───────────────────────────────────────────────────────

function buildAdminUser(): AuthUser {
  return buildUser({ role: 'admin', faculty: null, volunteer: null, registration: null });
}

function buildDeanUser(): AuthUser {
  return buildUser({ role: 'dean', faculty: FACULTY_A, volunteer: null, registration: null });
}

async function fillManualForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(AR.news.formTitleLabel), 'خبر يدوي كامل');
  fireEvent.change(screen.getByLabelText(AR.news.formDateLabel), {
    target: { value: '2026-11-19' },
  });
  await user.type(screen.getByLabelText(AR.news.formSummaryLabel), 'ملخص الخبر اليدوي');
  await user.type(screen.getByLabelText(AR.news.formBodyLabel), 'النص الكامل للخبر اليدوي بالتفصيل');
  // FR-012: a published item always has a photo — attach one (the
  // downscale helper is mocked, yielding REPLACED_PHOTO_DATA_URL) so the
  // filled form is genuinely submittable.
  const fileInput = document.getElementById('news-photo') as HTMLInputElement;
  await user.upload(fileInput, new File(['pixels'], 'manual.jpg', { type: 'image/jpeg' }));
  await waitFor(() => {
    expect(screen.getByRole('img', { name: 'خبر يدوي كامل' })).toHaveAttribute(
      'src',
      REPLACED_PHOTO_DATA_URL
    );
  });
}

// ── T054: manage page ───────────────────────────────────────────────────────

describe('News manage page (T054)', () => {
  it('renders_rows_with_thumbnail_date_excerpt_badge_and_delete_removes_the_row_after_confirmation', async () => {
    seedItems([
      buildListItem({ _id: 'news-1', title: 'خبر للإدارة', isExcerpt: true, isNewest: true }),
      buildListItem({ _id: 'news-2', title: 'خبر ثانٍ للإدارة', date: '2026-11-15T12:00:00.000Z' }),
    ]);
    const user = userEvent.setup();
    renderAppAt('/news/manage', buildAdminUser());

    expect(await screen.findByText('خبر للإدارة')).toBeInTheDocument();
    expect(screen.getByText('خبر ثانٍ للإدارة')).toBeInTheDocument();
    expect(screen.getByText(AR.news.excerptBadge)).toBeInTheDocument();
    expect(screen.getAllByText(formatDateAr('2026-11-19T12:00:00.000Z')).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: new RegExp(AR.news.addNews) })).toHaveAttribute(
      'href',
      '/news/new'
    );
    expect(
      screen.getAllByRole('link', { name: new RegExp(AR.common.edit) }).length
    ).toBeGreaterThan(0);
    const thumb = await screen.findByRole('img', { name: 'خبر للإدارة' });
    expect(thumb.getAttribute('src')).toMatch(/^blob:mock-/);

    await user.click(screen.getAllByRole('button', { name: new RegExp(AR.common.delete) })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(AR.news.deleteConfirmText)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: AR.common.delete }));

    await waitFor(() => {
      expect(screen.queryByText('خبر للإدارة')).not.toBeInTheDocument();
    });
    expect(deleteRequests).toEqual(['news-1']);
    expect(screen.getByText('خبر ثانٍ للإدارة')).toBeInTheDocument();
  });
});

// ── T058: fetch flow ────────────────────────────────────────────────────────

describe('News form fetch flow (T058)', () => {
  it('a_successful_preview_fills_fields_turns_excerpt_on_shows_warnings_and_saves_nothing', async () => {
    fetchPreviewFixture = {
      title: 'عنوان الخبر المجلوب',
      summary: 'ملخص الخبر المجلوب من المنشور',
      body: 'نص المقتطف المجلوب من منشور فيسبوك بالتفصيل',
      date: null,
      photo: null,
      sourceUrl: 'https://www.facebook.com/share/p/FETCHED1/',
      isExcerpt: true,
      warnings: [
        { code: 'PHOTO_MISSING', message: 'لم يتم العثور على صورة للمنشور' },
        { code: 'DATE_MISSING', message: 'لم يتم العثور على تاريخ للمنشور' },
      ],
    };
    const user = userEvent.setup();
    renderAppAt('/news/new', buildAdminUser());

    await user.type(
      await screen.findByLabelText(AR.news.fetchUrlLabel),
      'https://www.facebook.com/share/p/FETCHED1/'
    );
    await user.click(screen.getByRole('button', { name: AR.news.fetchButton }));

    expect(await screen.findByDisplayValue('عنوان الخبر المجلوب')).toBeInTheDocument();
    expect(screen.getByDisplayValue('ملخص الخبر المجلوب من المنشور')).toBeInTheDocument();
    expect(screen.getByDisplayValue('نص المقتطف المجلوب من منشور فيسبوك بالتفصيل')).toBeInTheDocument();
    expect(screen.getByLabelText(AR.news.formExcerptLabel)).toBeChecked();
    expect(screen.getByLabelText(AR.news.formSourceUrlLabel)).toHaveValue(
      'https://www.facebook.com/share/p/FETCHED1/'
    );
    // Warnings are shown against the fields they concern.
    expect(screen.getByText('لم يتم العثور على صورة للمنشور')).toBeInTheDocument();
    expect(screen.getByText('لم يتم العثور على تاريخ للمنشور')).toBeInTheDocument();
    // Fetching alone issues NO save request.
    expect(fetchPreviewRequests).toHaveLength(1);
    expect(createRequests).toHaveLength(0);
    expect(patchRequests).toHaveLength(0);
  });

  it('coded_failures_show_the_arabic_taxonomy_message_create_nothing_and_leave_manual_entry_submittable', async () => {
    const user = userEvent.setup();
    renderAppAt('/news/new', buildAdminUser());
    await fillManualForm(user);
    await user.type(
      screen.getByLabelText(AR.news.fetchUrlLabel),
      'https://example.com/not-facebook'
    );

    fetchPreviewError = {
      status: 400,
      message: 'الرابط ليس رابط منشور فيسبوك صالحاً',
      code: 'NOT_FACEBOOK',
    };
    await user.click(screen.getByRole('button', { name: AR.news.fetchButton }));
    expect(await screen.findByText('الرابط ليس رابط منشور فيسبوك صالحاً')).toBeInTheDocument();
    expect(createRequests).toHaveLength(0);

    fetchPreviewError = {
      status: 422,
      message: 'تعذر جلب المنشور من فيسبوك حالياً',
      code: 'FETCH_BLOCKED',
    };
    await user.click(screen.getByRole('button', { name: AR.news.fetchButton }));
    expect(await screen.findByText('تعذر جلب المنشور من فيسبوك حالياً')).toBeInTheDocument();
    expect(createRequests).toHaveLength(0);

    // Manual entry is fully intact and submittable after the failures.
    expect(screen.getByDisplayValue('خبر يدوي كامل')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: AR.common.save }));
    await waitFor(() => {
      expect(createRequests).toHaveLength(1);
    });
    expect(createRequests[0].title).toBe('خبر يدوي كامل');
  });
});

// ── T059: duplicate warning ─────────────────────────────────────────────────

describe('News duplicate warning (T059)', () => {
  it('warns_before_submit_for_an_existing_source_and_creates_only_after_the_admin_proceeds', async () => {
    seedItems([
      buildListItem({
        _id: 'news-existing',
        sourceUrl: 'https://www.facebook.com/share/p/DUP123/',
      }),
    ]);
    const user = userEvent.setup();
    renderAppAt('/news/new', buildAdminUser());
    await fillManualForm(user);
    await user.type(
      screen.getByLabelText(AR.news.formSourceUrlLabel),
      'https://www.facebook.com/share/p/DUP123/'
    );

    await user.click(screen.getByRole('button', { name: AR.common.save }));
    expect(await screen.findByText(AR.news.duplicateWarning)).toBeInTheDocument();
    expect(createRequests).toHaveLength(0);
    expect(sourceExistsRequests.at(-1)?.url).toBe('https://www.facebook.com/share/p/DUP123/');
    expect(sourceExistsRequests.at(-1)?.excludeId).toBeNull();

    await user.click(screen.getByRole('button', { name: AR.news.duplicateProceed }));
    await waitFor(() => {
      expect(createRequests).toHaveLength(1);
    });
  });

  it('edit_mode_with_the_items_own_unchanged_link_does_not_warn_and_sends_excludeId', async () => {
    seedItems([
      buildListItem({
        _id: 'news-1',
        title: 'خبر التعديل',
        sourceUrl: 'https://www.facebook.com/share/p/OWN123/',
      }),
    ]);
    detailsById.set(
      'news-1',
      buildDetail({
        _id: 'news-1',
        title: 'خبر التعديل',
        sourceUrl: 'https://www.facebook.com/share/p/OWN123/',
      })
    );
    const user = userEvent.setup();
    renderAppAt('/news/news-1/edit', buildAdminUser());

    expect(await screen.findByDisplayValue('خبر التعديل')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: AR.common.save }));

    await waitFor(() => {
      expect(patchRequests).toHaveLength(1);
    });
    expect(screen.queryByText(AR.news.duplicateWarning)).not.toBeInTheDocument();
    expect(sourceExistsRequests.at(-1)?.excludeId).toBe('news-1');
    expect(sourceExistsRequests.at(-1)?.url).toBe('https://www.facebook.com/share/p/OWN123/');
  });
});

// ── T060: validation & submit payload ───────────────────────────────────────

describe('News form validation and payload (T060)', () => {
  it('blocks_a_missing_required_field_with_the_arabic_field_message_and_shows_counters', async () => {
    const user = userEvent.setup();
    renderAppAt('/news/new', buildAdminUser());

    expect(await screen.findByTestId('news-title-counter')).toHaveTextContent('0 / 200');
    expect(screen.getByTestId('news-summary-counter')).toHaveTextContent('0 / 300');
    expect(screen.getByTestId('news-body-counter')).toHaveTextContent('0 / 20000');

    await user.click(screen.getByRole('button', { name: AR.common.save }));
    expect(await screen.findByText(AR.news.titleRequired)).toBeInTheDocument();
    expect(screen.getByText(AR.news.summaryRequired)).toBeInTheDocument();
    expect(screen.getByText(AR.news.bodyRequired)).toBeInTheDocument();
    expect(screen.getByText(AR.news.dateRequired)).toBeInTheDocument();
    expect(createRequests).toHaveLength(0);
  });

  it('blocks_a_create_without_a_photo_with_the_arabic_photo_message', async () => {
    // FR-012 / data-model §2.1: a published item always has a photo — the
    // create form blocks a photo-less submit client-side (an upload or a
    // fetched preview photo satisfies it; edit mode never needs one).
    renderAppAt('/news/new', buildAdminUser());
    fireEvent.change(await screen.findByLabelText(AR.news.formTitleLabel), {
      target: { value: 'خبر بلا صورة' },
    });
    fireEvent.change(screen.getByLabelText(AR.news.formSummaryLabel), {
      target: { value: 'ملخص خبر مكتمل الحقول عدا الصورة' },
    });
    fireEvent.change(screen.getByLabelText(AR.news.formBodyLabel), {
      target: { value: 'نص خبر مكتمل الحقول لكنه بلا صورة مرفقة على الإطلاق' },
    });
    fireEvent.change(screen.getByLabelText(AR.news.formDateLabel), {
      target: { value: '2026-11-19' },
    });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: AR.common.save }));
    expect(await screen.findByText(AR.news.photoRequired)).toBeInTheDocument();
    expect(createRequests).toHaveLength(0);
  });

  it('blocks_over_limit_title_summary_and_body_with_counters_visible', async () => {
    renderAppAt('/news/new', buildAdminUser());
    fireEvent.change(await screen.findByLabelText(AR.news.formTitleLabel), {
      target: { value: 'ع'.repeat(201) },
    });
    fireEvent.change(screen.getByLabelText(AR.news.formSummaryLabel), {
      target: { value: 'ع'.repeat(301) },
    });
    fireEvent.change(screen.getByLabelText(AR.news.formBodyLabel), {
      target: { value: 'ع'.repeat(20_001) },
    });
    fireEvent.change(screen.getByLabelText(AR.news.formDateLabel), {
      target: { value: '2026-11-19' },
    });
    expect(screen.getByTestId('news-title-counter')).toHaveTextContent('201 / 200');
    expect(screen.getByTestId('news-body-counter')).toHaveTextContent('20001 / 20000');

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: AR.common.save }));
    expect(await screen.findByText(AR.news.titleTooLong)).toBeInTheDocument();
    expect(screen.getByText(AR.news.summaryTooLong)).toBeInTheDocument();
    expect(screen.getByText(AR.news.bodyTooLong)).toBeInTheDocument();
    expect(createRequests).toHaveLength(0);
  });

  it('edit_mode_unchanged_photo_omits_photo_and_never_sends_photoUrl_and_the_preview_is_a_blob', async () => {
    seedItems([buildListItem({ _id: 'news-1', title: 'خبر بصورة ثابتة' })]);
    detailsById.set('news-1', buildDetail({ _id: 'news-1', title: 'خبر بصورة ثابتة' }));
    const user = userEvent.setup();
    const { container } = renderAppAt('/news/news-1/edit', buildAdminUser());

    expect(await screen.findByDisplayValue('خبر بصورة ثابتة')).toBeInTheDocument();
    // The existing-photo preview loads through the authenticated blob
    // mechanism: an object URL, with the Authorization header asserted by
    // the MSW photo route, and photoUrl never used as a native img src.
    const preview = await screen.findByRole('img', { name: 'خبر بصورة ثابتة' });
    expect(preview.getAttribute('src')).toMatch(/^blob:mock-/);
    const photoRequest = photoRequests.find((entry) => entry.id === 'news-1');
    expect(photoRequest?.authorization).toBe(`Bearer ${TOKEN}`);
    for (const img of Array.from(container.querySelectorAll('img'))) {
      expect(img.getAttribute('src')).not.toBe('/api/news/news-1/photo');
      expect(img.getAttribute('src')).not.toContain('/api/news/news-1/photo');
    }

    await user.click(screen.getByRole('button', { name: AR.common.save }));
    await waitFor(() => {
      expect(patchRequests).toHaveLength(1);
    });
    const payload = patchRequests[0].body;
    expect('photo' in payload).toBe(false);
    expect('photoUrl' in payload).toBe(false);
  });

  it('edit_mode_replacing_the_photo_includes_the_new_data_url_in_the_payload', async () => {
    seedItems([buildListItem({ _id: 'news-1', title: 'خبر بصورة ثابتة' })]);
    detailsById.set('news-1', buildDetail({ _id: 'news-1', title: 'خبر بصورة ثابتة' }));
    const user = userEvent.setup();
    renderAppAt('/news/news-1/edit', buildAdminUser());

    expect(await screen.findByDisplayValue('خبر بصورة ثابتة')).toBeInTheDocument();
    const fileInput = document.getElementById('news-photo') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    await user.upload(fileInput, new File(['pixels'], 'replaced.jpg', { type: 'image/jpeg' }));
    await waitFor(() => {
      const preview = screen.getByRole('img', { name: 'خبر بصورة ثابتة' });
      expect(preview.getAttribute('src')).toBe(REPLACED_PHOTO_DATA_URL);
    });

    await user.click(screen.getByRole('button', { name: AR.common.save }));
    await waitFor(() => {
      expect(patchRequests).toHaveLength(1);
    });
    expect(patchRequests[0].body.photo).toBe(REPLACED_PHOTO_DATA_URL);
    expect('photoUrl' in patchRequests[0].body).toBe(false);
  });
});

// ── T061: role visibility ───────────────────────────────────────────────────

describe('News role visibility (T061)', () => {
  it('dean_and_student_never_see_the_manage_button_on_the_listing', async () => {
    seedItems([buildListItem({ _id: 'news-1' })]);
    const first = renderAppAt('/news', buildDeanUser());
    expect(await screen.findByText('خبر تطوعي جديد')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: new RegExp(AR.news.manage) })).not.toBeInTheDocument();
    first.unmount();

    renderAppAt('/news', buildUser());
    expect(await screen.findByText('خبر تطوعي جديد')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: new RegExp(AR.news.manage) })).not.toBeInTheDocument();
  });

  it('student_is_role_blocked_from_manage_and_form_routes', async () => {
    seedItems([]);
    renderAppAt('/news/manage', buildUser());
    await waitFor(() => {
      expect(window.location.pathname).toBe('/home');
    });
    expect(screen.queryByText(AR.news.manage)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(AR.news.formTitleLabel)).not.toBeInTheDocument();
  });

  it('dean_is_role_blocked_from_the_create_form_route', async () => {
    seedItems([]);
    renderAppAt('/news/new', buildDeanUser());
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
    expect(screen.queryByLabelText(AR.news.formTitleLabel)).not.toBeInTheDocument();
    expect(screen.queryByText(AR.news.fetchPanelTitle)).not.toBeInTheDocument();
  });
});

// ── T071 (client): dynamic marker transfer on date edit ─────────────────────

describe('News marker transfer on edit (T071 client)', () => {
  it('the_re_rendered_listing_shows_the_marker_on_the_edited_item_only_and_home_membership_follows', async () => {
    seedItems([
      buildListItem({ _id: 'news-a', title: 'الخبر الأصلي الأحدث', isNewest: true }),
      buildListItem({ _id: 'news-b', title: 'الخبر المعدل تاريخه', date: '2026-11-15T12:00:00.000Z' }),
      buildListItem({ _id: 'news-c', title: 'خبر ثالث', date: '2026-11-10T12:00:00.000Z' }),
      buildListItem({ _id: 'news-d', title: 'خبر رابع قديم', date: '2026-11-05T12:00:00.000Z' }),
    ]);
    const first = renderAppAt('/news', buildUser());
    expect(await screen.findByText('الخبر الأصلي الأحدث')).toBeInTheDocument();
    expect(screen.getAllByText(AR.news.newestBadge)).toHaveLength(1);
    first.unmount();

    // After the admin edits news-b's date to become the newest, the server
    // ordering + flag change: news-b first and flagged, news-a unflagged.
    listItems = [
      buildListItem({ _id: 'news-b', title: 'الخبر المعدل تاريخه', date: '2026-11-20T12:00:00.000Z', isNewest: true }),
      buildListItem({ _id: 'news-a', title: 'الخبر الأصلي الأحدث' }),
      buildListItem({ _id: 'news-c', title: 'خبر ثالث', date: '2026-11-10T12:00:00.000Z' }),
      buildListItem({ _id: 'news-d', title: 'خبر رابع قديم', date: '2026-11-05T12:00:00.000Z' }),
    ];
    const second = renderAppAt('/news', buildUser());
    expect(await screen.findByText('الخبر المعدل تاريخه')).toBeInTheDocument();
    expect(screen.getAllByText(AR.news.newestBadge)).toHaveLength(1);
    const editedCard = screen
      .getAllByRole('link')
      .find((link) => link.getAttribute('href') === '/news/news-b');
    expect(editedCard).toBeDefined();
    expect(within(editedCard as HTMLElement).getByText(AR.news.newestBadge)).toBeInTheDocument();
    const originalCard = screen
      .getAllByRole('link')
      .find((link) => link.getAttribute('href') === '/news/news-a');
    expect(
      within(originalCard as HTMLElement).queryByText(AR.news.newestBadge)
    ).not.toBeInTheDocument();
    second.unmount();

    // Home block membership follows the new ordering (latest 3: b, a, c).
    renderAppAt('/home', buildUser());
    expect(await screen.findByText(AR.news.homeBlockTitle)).toBeInTheDocument();
    expect(screen.getByText('الخبر المعدل تاريخه')).toBeInTheDocument();
    expect(screen.getByText('خبر ثالث')).toBeInTheDocument();
    expect(screen.queryByText('خبر رابع قديم')).not.toBeInTheDocument();
  });
});

// ── T072 (client): delete-newest backfill ───────────────────────────────────

describe('News delete-newest backfill (T072 client)', () => {
  it('the_listing_and_home_block_reflect_the_transferred_marker_and_the_backfilled_third_slot', async () => {
    seedItems([
      buildListItem({ _id: 'news-1', title: 'الأحدث المحذوف', isNewest: true }),
      buildListItem({ _id: 'news-2', title: 'التالي في الترتيب', date: '2026-11-18T12:00:00.000Z' }),
      buildListItem({ _id: 'news-3', title: 'الثالث في الترتيب', date: '2026-11-17T12:00:00.000Z' }),
      buildListItem({ _id: 'news-4', title: 'الرابع في الترتيب', date: '2026-11-16T12:00:00.000Z' }),
    ]);
    const first = renderAppAt('/news', buildUser());
    expect(await screen.findByText('الأحدث المحذوف')).toBeInTheDocument();
    expect(screen.getAllByText(AR.news.newestBadge)).toHaveLength(1);
    first.unmount();

    // The newest is deleted server-side: news-2 inherits the marker.
    listItems = [
      buildListItem({ _id: 'news-2', title: 'التالي في الترتيب', date: '2026-11-18T12:00:00.000Z', isNewest: true }),
      buildListItem({ _id: 'news-3', title: 'الثالث في الترتيب', date: '2026-11-17T12:00:00.000Z' }),
      buildListItem({ _id: 'news-4', title: 'الرابع في الترتيب', date: '2026-11-16T12:00:00.000Z' }),
    ];
    const second = renderAppAt('/news', buildUser());
    expect(await screen.findByText('التالي في الترتيب')).toBeInTheDocument();
    expect(screen.queryByText('الأحدث المحذوف')).not.toBeInTheDocument();
    expect(screen.getAllByText(AR.news.newestBadge)).toHaveLength(1);
    const newNewestCard = screen
      .getAllByRole('link')
      .find((link) => link.getAttribute('href') === '/news/news-2');
    expect(
      within(newNewestCard as HTMLElement).getByText(AR.news.newestBadge)
    ).toBeInTheDocument();
    second.unmount();

    // Home block backfills its third slot with news-4.
    renderAppAt('/home', buildUser());
    expect(await screen.findByText(AR.news.homeBlockTitle)).toBeInTheDocument();
    expect(screen.getByText('التالي في الترتيب')).toBeInTheDocument();
    expect(screen.getByText('الرابع في الترتيب')).toBeInTheDocument();
    expect(screen.queryByText('الأحدث المحذوف')).not.toBeInTheDocument();
  });
});
