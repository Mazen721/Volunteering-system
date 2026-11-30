import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import type { AppEnv } from '../src/config/env.js';
import { loadEnv } from '../src/config/env.js';
import type { Faculty, UserRole, UserStatus } from '../src/constants/enums.js';
import { FACULTIES, NEWS_PHOTO_MAX_LENGTH } from '../src/constants/enums.js';
import { NEWS_SEED_ENTRIES, seedNews } from '../src/seed/newsSeed.js';
import { assertDemoSeedAllowed, seedDatabase } from '../src/seed/seed.js';
import { NewsItem } from '../src/models/NewsItem.js';
import type { NewsItemLean } from '../src/models/NewsItem.js';
import { NewsAuditRecord } from '../src/models/NewsAuditRecord.js';
import { User } from '../src/models/User.js';
import { computeSourceKey } from '../src/services/news.service.js';
import {
  createNewsFetchService,
  NewsFetchError,
  type NewsFetchLimits,
  type NewsFetchResolveHost,
  type NewsFetchTransport,
} from '../src/services/newsFetch.service.js';
import { setNewsFetchServiceForTests } from '../src/routes/news.routes.js';
import { AppError } from '../src/utils/errors.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_news';
const FACULTY_A = FACULTIES[0];
const FACULTY_B = FACULTIES[1];

interface AccountResult {
  id: string;
  token: string;
  user: mongoose.Types.ObjectId;
}

interface NewsListItemBody {
  _id: string;
  title: string;
  summary: string;
  date: string;
  sourceUrl: string;
  isExcerpt: boolean;
  photoUrl: string;
  isNewest: boolean;
}

interface NewsListBody {
  news: NewsListItemBody[];
  nextCursor: string | null;
  total: number;
}

interface NewsAdminBody {
  _id: string;
  title: string;
  summary: string;
  body: string;
  date: string;
  sourceUrl: string;
  isExcerpt: boolean;
  photoUrl: string;
  createdBy: string;
  duplicateSource: boolean;
}

interface ErrorBody {
  message: string;
  errors?: { field: string; message: string }[];
}

async function createAccount(options: {
  email: string;
  role: UserRole;
  status: UserStatus;
  faculty: Faculty | null;
}): Promise<AccountResult> {
  const passwordHash = await bcrypt.hash('Password123!', 10);
  const doc = await User.create({
    email: options.email,
    passwordHash,
    fullName: `حساب ${options.email}`,
    role: options.role,
    status: options.status,
    faculty: options.faculty,
  });
  return {
    id: doc._id.toString(),
    token: jwt.sign({ sub: doc._id.toString(), role: options.role }, loadEnv().jwtSecret, {
      expiresIn: '1h',
    }),
    user: doc._id,
  };
}

function toDataUrl(buffer: Buffer, mime: string): string {
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

async function tinyJpegDataUrl(red = 200, green = 30, blue = 30): Promise<string> {
  const buffer = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: red, g: green, b: blue } },
  })
    .jpeg()
    .toBuffer();
  return toDataUrl(buffer, 'image/jpeg');
}

async function tinyPngDataUrl(): Promise<string> {
  const buffer = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 30, g: 30, b: 220 } },
  })
    .png()
    .toBuffer();
  return toDataUrl(buffer, 'image/png');
}

async function exifJpegDataUrl(): Promise<string> {
  const buffer = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 255, g: 0, b: 0 } },
  })
    .withExif({ IFD0: { Copyright: 'NewsTestExif' } })
    .jpeg()
    .toBuffer();
  const metadata = await sharp(buffer).metadata();
  assert.ok(metadata.exif && metadata.exif.length > 0, 'fixture must carry EXIF');
  return toDataUrl(buffer, 'image/jpeg');
}

/** Hand-muxed animated WebP with `frames` ANMF chunks (sharp cannot author one directly). */
async function animatedWebpDataUrl(frames: number): Promise<string> {
  const width = 10;
  const height = 10;
  const still = await sharp({
    create: { width, height, channels: 3, background: { r: 255, g: 0, b: 0 } },
  })
    .webp({ lossless: true })
    .toBuffer();
  let offset = 12;
  let vp8l: Buffer | null = null;
  while (offset < still.length) {
    const id = still.toString('ascii', offset, offset + 4);
    const size = still.readUInt32LE(offset + 4);
    if (id === 'VP8L') {
      vp8l = Buffer.from(still.subarray(offset + 8, offset + 8 + size));
    }
    offset += 8 + size + (size % 2);
  }
  assert.ok(vp8l, 'fixture must contain a VP8L chunk');
  const chunk = (id: string, data: Buffer): Buffer => {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(data.length);
    const pad = data.length % 2 ? Buffer.from([0]) : Buffer.alloc(0);
    return Buffer.concat([Buffer.from(id), size, data, pad]);
  };
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x02;
  vp8x.writeUIntLE(width - 1, 4, 3);
  vp8x.writeUIntLE(height - 1, 7, 3);
  const parts: Buffer[] = [chunk('VP8X', vp8x), chunk('ANIM', Buffer.alloc(6))];
  for (let frame = 0; frame < frames; frame += 1) {
    const header = Buffer.alloc(16);
    header.writeUIntLE(width - 1, 6, 3);
    header.writeUIntLE(height - 1, 9, 3);
    header.writeUIntLE(100, 12, 3);
    parts.push(chunk('ANMF', Buffer.concat([header, chunk('VP8L', vp8l)])));
  }
  const body = Buffer.concat(parts);
  const riffSize = Buffer.alloc(4);
  riffSize.writeUInt32LE(4 + body.length);
  const animated = Buffer.concat([Buffer.from('RIFF'), riffSize, Buffer.from('WEBP'), body]);
  const metadata = await sharp(animated).metadata();
  assert.equal(metadata.pages, frames, 'fixture must report the crafted frame count');
  return toDataUrl(animated, 'image/webp');
}

describe('News Section — Phase N-0 server foundation', () => {
  let env: AppEnv;
  let apiServer: TestServer;
  let admin: AccountResult;
  let dean: AccountResult;
  let student: AccountResult;
  let pendingStudent: AccountResult;
  let rejectedStudent: AccountResult;
  let disabledStudent: AccountResult;
  let tinyPhoto: string;

  async function validPayload(
    overrides: Record<string, unknown> = {}
  ): Promise<Record<string, unknown>> {
    return {
      title: 'خبر تطوعي جديد',
      summary: 'ملخص قصير للخبر التطوعي',
      body: 'النص الكامل للخبر التطوعي بتفاصيله كلها',
      photo: tinyPhoto,
      date: '2026-11-19',
      sourceUrl: 'https://www.facebook.com/share/p/ABC123/',
      isExcerpt: false,
      ...overrides,
    };
  }

  async function createViaApi(overrides: Record<string, unknown> = {}) {
    return apiJson<{ news: NewsAdminBody }>(apiServer.baseUrl, '/api/news', admin.token, {
      method: 'POST',
      body: JSON.stringify(await validPayload(overrides)),
    });
  }

  async function insertDirect(options: {
    title: string;
    date: string;
    createdAt?: Date;
    sourceUrl?: string;
  }): Promise<string> {
    const created = await NewsItem.create({
      title: options.title,
      summary: 'ملخص مباشر',
      body: 'نص مباشر',
      photo: tinyPhoto,
      date: new Date(`${options.date}T12:00:00.000Z`),
      sourceUrl: options.sourceUrl ?? '',
      sourceKey: computeSourceKey(options.sourceUrl ?? ''),
      isExcerpt: false,
      createdBy: admin.user,
      updatedBy: admin.user,
    });
    if (options.createdAt) {
      await NewsItem.updateOne(
        { _id: created._id },
        { $set: { createdAt: options.createdAt, updatedAt: options.createdAt } }
      );
    }
    return created._id.toString();
  }

  before(async () => {
    env = loadEnv();
    await connectDatabase(buildTestDbUri(env.mongoUri, TEST_DB_NAME));
    assert.equal(mongoose.connection.name, TEST_DB_NAME);
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), NewsItem.init(), NewsAuditRecord.init()]);
    const app = createApp({ clientUrl: env.clientUrl, jwtSecret: env.jwtSecret });
    apiServer = await startTestServer(app);

    tinyPhoto = await tinyJpegDataUrl();
    admin = await createAccount({
      email: 'news-admin@mnu.edu.eg',
      role: 'admin',
      status: 'active',
      faculty: null,
    });
    dean = await createAccount({
      email: 'news-dean@mnu.edu.eg',
      role: 'dean',
      status: 'active',
      faculty: FACULTY_A,
    });
    student = await createAccount({
      email: 'news-student@mnu.edu.eg',
      role: 'student',
      status: 'active',
      faculty: FACULTY_B,
    });
    pendingStudent = await createAccount({
      email: 'news-pending@mnu.edu.eg',
      role: 'student',
      status: 'pending',
      faculty: FACULTY_B,
    });
    rejectedStudent = await createAccount({
      email: 'news-rejected@mnu.edu.eg',
      role: 'student',
      status: 'rejected',
      faculty: FACULTY_B,
    });
    disabledStudent = await createAccount({
      email: 'news-disabled@mnu.edu.eg',
      role: 'student',
      status: 'disabled',
      faculty: FACULTY_B,
    });
  });

  after(async () => {
    if (apiServer) {
      await apiServer.close();
    }
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  beforeEach(async () => {
    await Promise.all([NewsItem.deleteMany({}), NewsAuditRecord.deleteMany({})]);
  });

  // ---- T011: RBAC & status gate ----

  it('reads_return_200_for_all_roles_with_byte_identical_listings', async () => {
    const created = await createViaApi();
    assert.equal(created.status, 201);

    for (const account of [admin, dean, student]) {
      const list = await apiJson<NewsListBody>(apiServer.baseUrl, '/api/news', account.token);
      assert.equal(list.status, 200);
      assert.equal(list.body.total, 1);
      const item = list.body.news[0];
      assert.ok(item);
      assert.equal(item?.title, 'خبر تطوعي جديد');
      assert.equal(item?.photoUrl, `/api/news/${created.body.news._id}/photo`);
      assert.equal(item?.isNewest, true);
      assert.ok(!('photo' in (item as unknown as Record<string, unknown>)));
      assert.ok(!('body' in (item as unknown as Record<string, unknown>)));

      const detail = await apiJson<{ news: NewsAdminBody }>(
        apiServer.baseUrl,
        `/api/news/${created.body.news._id}`,
        account.token
      );
      assert.equal(detail.status, 200);
      assert.equal(detail.body.news.body, 'النص الكامل للخبر التطوعي بتفاصيله كلها');
    }

    // No faculty scoping (FR-006): dean (faculty A) and student (faculty B)
    // receive byte-identical listings.
    const deanRaw = await fetch(`${apiServer.baseUrl}/api/news`, {
      headers: { Authorization: `Bearer ${dean.token}` },
    });
    const studentRaw = await fetch(`${apiServer.baseUrl}/api/news`, {
      headers: { Authorization: `Bearer ${student.token}` },
    });
    assert.equal(await deanRaw.text(), await studentRaw.text());
  });

  it('mutations_and_source_exists_forbidden_for_dean_and_student', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;
    for (const account of [dean, student]) {
      const post = await apiJson<ErrorBody>(apiServer.baseUrl, '/api/news', account.token, {
        method: 'POST',
        body: JSON.stringify(await validPayload()),
      });
      assert.equal(post.status, 403);
      const patch = await apiJson<ErrorBody>(apiServer.baseUrl, `/api/news/${id}`, account.token, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'محاولة تعديل' }),
      });
      assert.equal(patch.status, 403);
      const del = await apiJson<ErrorBody>(apiServer.baseUrl, `/api/news/${id}`, account.token, {
        method: 'DELETE',
      });
      assert.equal(del.status, 403);
      const exists = await apiJson<ErrorBody>(
        apiServer.baseUrl,
        '/api/news/source-exists?url=https://www.facebook.com/share/p/ABC123/',
        account.token
      );
      assert.equal(exists.status, 403);
    }
    assert.equal(await NewsItem.countDocuments({}), 1);
  });

  it('non_active_accounts_forbidden_on_every_news_endpoint', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;
    const cases: { account: AccountResult; message: string }[] = [
      { account: pendingStudent, message: 'حسابك قيد المراجعة' },
      { account: rejectedStudent, message: 'تم رفض طلب التسجيل' },
      { account: disabledStudent, message: 'تم تعطيل الحساب' },
    ];
    for (const { account, message } of cases) {
      const attempts: [string, RequestInit][] = [
        ['/api/news', {}],
        [`/api/news/${id}`, {}],
        [`/api/news/${id}/photo`, {}],
        ['/api/news/source-exists?url=https://www.facebook.com/share/p/ABC123/', {}],
        ['/api/news', { method: 'POST', body: JSON.stringify(await validPayload()) }],
        [`/api/news/${id}`, { method: 'PATCH', body: JSON.stringify({ title: 'x' }) }],
        [`/api/news/${id}`, { method: 'DELETE' }],
      ];
      for (const [route, options] of attempts) {
        const res = await apiJson<ErrorBody>(apiServer.baseUrl, route, account.token, options);
        assert.equal(res.status, 403, `${route} must be 403`);
        assert.equal(res.body.message, message);
      }
    }
  });

  it('unauthenticated_requests_return_401', async () => {
    const list = await fetch(`${apiServer.baseUrl}/api/news`);
    assert.equal(list.status, 401);
    const post = await fetch(`${apiServer.baseUrl}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(await validPayload()),
    });
    assert.equal(post.status, 401);
  });

  it('unauthorized_admin_endpoint_rejected_regardless_of_body', async () => {
    const invalidBodyPost = await apiJson<ErrorBody>(apiServer.baseUrl, '/api/news', dean.token, {
      method: 'POST',
      body: JSON.stringify({ totally: 'invalid' }),
    });
    assert.equal(invalidBodyPost.status, 403);
    const created = await createViaApi();
    const invalidBodyPatch = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/news/${created.body.news._id}`,
      student.token,
      { method: 'PATCH', body: JSON.stringify({ title: 42 }) }
    );
    assert.equal(invalidBodyPatch.status, 403);
  });

  it('over_limit_body_rejected_413_by_the_parser', async () => {
    const huge = JSON.stringify({ photo: `data:image/jpeg;base64,${'A'.repeat(2_200_000)}` });
    const response = await fetch(`${apiServer.baseUrl}/api/news`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.token}`,
        'Content-Type': 'application/json',
      },
      body: huge,
    });
    assert.equal(response.status, 413);
  });

  // ---- T012: validation ----

  it('missing_required_fields_return_400_with_arabic_per_field_errors', async () => {
    const res = await apiJson<ErrorBody>(apiServer.baseUrl, '/api/news', admin.token, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
    const fields = (res.body.errors ?? []).map((entry) => entry.field);
    for (const field of ['title', 'summary', 'body', 'photo', 'date']) {
      assert.ok(fields.includes(field), `expected an error for ${field}`);
    }
    assert.ok((res.body.errors ?? []).every((entry) => entry.message.length > 0));
  });

  it('over_limit_title_summary_body_rejected_never_truncated', async () => {
    const title = await createViaApi({ title: 'ع'.repeat(201) });
    assert.equal(title.status, 400);
    const summary = await createViaApi({ summary: 'ع'.repeat(301) });
    assert.equal(summary.status, 400);
    const body = await createViaApi({ body: 'ع'.repeat(20_001) });
    assert.equal(body.status, 400);
    assert.equal(await NewsItem.countDocuments({}), 0);
  });

  it('isExcerpt_true_with_empty_source_rejected_400', async () => {
    const emptySource = await createViaApi({ isExcerpt: true, sourceUrl: '' });
    assert.equal(emptySource.status, 400);
    const payload = await validPayload({ isExcerpt: true });
    delete payload.sourceUrl;
    const missingSource = await apiJson<ErrorBody>(apiServer.baseUrl, '/api/news', admin.token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    assert.equal(missingSource.status, 400);
    const withSource = await createViaApi({ isExcerpt: true });
    assert.equal(withSource.status, 201);
  });

  it('invalid_photo_pattern_and_over_length_photo_rejected_400', async () => {
    const badPattern = await createViaApi({ photo: '/api/news/some-id/photo' });
    assert.equal(badPattern.status, 400);
    const overLength = await createViaApi({
      photo: `data:image/jpeg;base64,${'A'.repeat(1_400_001)}`,
    });
    assert.equal(overLength.status, 400);
  });

  it('date_yyyy_mm_dd_stored_at_utc_noon_and_returned_unchanged', async () => {
    const created = await createViaApi({ date: '2026-11-19' });
    assert.equal(created.status, 201);
    assert.equal(created.body.news.date, '2026-11-19T12:00:00.000Z');
    const detail = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${created.body.news._id}`,
      student.token
    );
    assert.equal(detail.body.news.date, '2026-11-19T12:00:00.000Z');
  });

  // ---- T013: ordering, cursor pagination, read limit ----

  it('listing_orders_date_desc_createdAt_desc_id_desc_deterministically', async () => {
    const sharedCreatedAt = new Date('2026-11-20T10:00:00.000Z');
    const first = await insertDirect({
      title: 'أول',
      date: '2026-11-19',
      createdAt: sharedCreatedAt,
    });
    const second = await insertDirect({
      title: 'ثانٍ',
      date: '2026-11-19',
      createdAt: sharedCreatedAt,
    });
    const third = await insertDirect({
      title: 'ثالث',
      date: '2026-11-19',
      createdAt: sharedCreatedAt,
    });
    const newerDate = await insertDirect({ title: 'تاريخ أحدث', date: '2026-11-21' });
    const olderDate = await insertDirect({ title: 'تاريخ أقدم', date: '2026-11-18' });

    const list = await apiJson<NewsListBody>(apiServer.baseUrl, '/api/news', student.token);
    assert.equal(list.status, 200);
    const expectedSameDay = [first, second, third].sort().reverse();
    assert.deepEqual(
      list.body.news.map((item) => item._id),
      [newerDate, ...expectedSameDay, olderDate]
    );
  });

  it('exactly_one_isNewest_across_pages_and_future_dated_item_sorts_first', async () => {
    for (let day = 10; day <= 14; day += 1) {
      await insertDirect({ title: `خبر ${day}`, date: `2026-11-${day}` });
    }
    const futureId = await insertDirect({ title: 'خبر مستقبلي', date: '2030-01-01' });

    const seen: NewsListItemBody[] = [];
    let cursor: string | null = null;
    do {
      const route: string = cursor
        ? `/api/news?limit=2&cursor=${encodeURIComponent(cursor)}`
        : '/api/news?limit=2';
      const page = await apiJson<NewsListBody>(apiServer.baseUrl, route, student.token);
      assert.equal(page.status, 200);
      seen.push(...page.body.news);
      cursor = page.body.nextCursor;
    } while (cursor !== null);

    assert.equal(seen.length, 6);
    assert.equal(seen[0]?._id, futureId);
    const flagged = seen.filter((item) => item.isNewest);
    assert.equal(flagged.length, 1);
    assert.equal(flagged[0]?._id, futureId);
  });

  it('limit_clamped_to_50_and_cursor_traversal_visits_every_item_once_in_order', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 55; index += 1) {
      const day = String(1 + (index % 28)).padStart(2, '0');
      ids.push(await insertDirect({ title: `مجمع ${index}`, date: `2026-10-${day}` }));
    }
    const clamped = await apiJson<NewsListBody>(
      apiServer.baseUrl,
      '/api/news?limit=100',
      admin.token
    );
    assert.equal(clamped.body.news.length, 50);
    assert.equal(clamped.body.total, 55);
    assert.ok(clamped.body.nextCursor !== null);

    const visited: string[] = [];
    let cursor: string | null = null;
    do {
      const route: string = cursor
        ? `/api/news?limit=20&cursor=${encodeURIComponent(cursor)}`
        : '/api/news?limit=20';
      const page = await apiJson<NewsListBody>(apiServer.baseUrl, route, admin.token);
      visited.push(...page.body.news.map((item) => item._id));
      cursor = page.body.nextCursor;
    } while (cursor !== null);

    assert.equal(visited.length, 55);
    assert.equal(new Set(visited).size, 55);
    assert.deepEqual(new Set(visited), new Set(ids));
    // Traversal order equals the single big-page order.
    const bigPage = await apiJson<NewsListBody>(
      apiServer.baseUrl,
      '/api/news?limit=50',
      admin.token
    );
    assert.deepEqual(
      visited.slice(0, 50),
      bigPage.body.news.map((item) => item._id)
    );
  });

  it('malformed_cursor_rejected_400', async () => {
    const garbage = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      '/api/news?cursor=%25%25%25',
      student.token
    );
    assert.equal(garbage.status, 400);
    const wrongShape = Buffer.from(JSON.stringify({ x: 1 }), 'utf8').toString('base64url');
    const shaped = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/news?cursor=${encodeURIComponent(wrongShape)}`,
      student.token
    );
    assert.equal(shaped.status, 400);
  });

  it('empty_collection_returns_empty_shape', async () => {
    const list = await apiJson<NewsListBody>(apiServer.baseUrl, '/api/news', student.token);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body, { news: [], nextCursor: null, total: 0 });
  });

  it('repeated_reads_beyond_the_global_rate_limiter_return_429', async () => {
    const limitedApp = createApp({
      clientUrl: env.clientUrl,
      jwtSecret: env.jwtSecret,
      rateLimit: { global: { limit: 3, windowMs: 60_000 } },
    });
    const limitedServer = await startTestServer(limitedApp);
    try {
      const token = jwt.sign({ sub: student.id, role: 'student' }, env.jwtSecret, {
        expiresIn: '1h',
      });
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const response = await fetch(`${limitedServer.baseUrl}/api/news`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        statuses.push(response.status);
        await response.text();
      }
      assert.deepEqual(statuses, [200, 200, 200, 429]);
    } finally {
      await limitedServer.close();
    }
  });

  // ---- T014: photo route ----

  it('photo_route_serves_bytes_with_etag_cache_headers_and_304', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;
    const stored = await NewsItem.findById(id).lean();
    assert.ok(stored);
    const storedBytes = Buffer.from(stored.photo.split(',')[1] ?? '', 'base64');

    const response = await fetch(`${apiServer.baseUrl}/api/news/${id}/photo`, {
      headers: { Authorization: `Bearer ${student.token}` },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    const etag = response.headers.get('etag');
    assert.ok(etag);
    assert.equal(response.headers.get('cache-control'), 'private, max-age=0, must-revalidate');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(
      (response.headers.get('content-security-policy') ?? '').includes("default-src 'none'")
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(bytes, storedBytes);

    const revalidated = await fetch(`${apiServer.baseUrl}/api/news/${id}/photo`, {
      headers: { Authorization: `Bearer ${student.token}`, 'If-None-Match': etag ?? '' },
    });
    assert.equal(revalidated.status, 304);
    assert.equal((await revalidated.text()).length, 0);
  });

  it('thumb_route_serves_a_640px_derivative_with_the_same_etag_contract', async () => {
    // A wide, photo-like source (random-noise raw pixels → realistic JPEG size).
    const width = 1200;
    const height = 800;
    const raw = Buffer.alloc(width * height * 3);
    for (let index = 0; index < raw.length; index += 1) {
      raw[index] = Math.floor(Math.random() * 256);
    }
    const wideBuffer = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg().toBuffer();
    const created = await createViaApi({
      photo: `data:image/jpeg;base64,${wideBuffer.toString('base64')}`,
    });
    const id = created.body.news._id;

    // The list DTO advertises the thumbnail variant alongside the full photo.
    const list = await apiJson<{ news: { _id: string; photoThumbUrl?: string }[] }>(
      apiServer.baseUrl,
      '/api/news',
      student.token
    );
    const listed = list.body.news.find((item) => item._id === id);
    assert.equal(listed?.photoThumbUrl, `/api/news/${id}/photo/thumb`);

    const response = await fetch(`${apiServer.baseUrl}/api/news/${id}/photo/thumb`, {
      headers: { Authorization: `Bearer ${student.token}`, Origin: 'http://localhost:5173' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.equal(response.headers.get('cache-control'), 'private, max-age=0, must-revalidate');
    // The browser client can only read the ETag cross-origin when CORS
    // exposes it — without this, no revalidation is possible at all.
    assert.ok(
      (response.headers.get('access-control-expose-headers') ?? '')
        .toLowerCase()
        .includes('etag')
    );
    const etag = response.headers.get('etag');
    assert.ok(etag);
    const thumbBytes = Buffer.from(await response.arrayBuffer());
    const metadata = await sharp(thumbBytes).metadata();
    assert.equal(metadata.width, 640);

    const full = await fetch(`${apiServer.baseUrl}/api/news/${id}/photo`, {
      headers: { Authorization: `Bearer ${student.token}` },
    });
    const fullBytes = Buffer.from(await full.arrayBuffer());
    assert.ok(
      thumbBytes.length < fullBytes.length,
      `thumb (${thumbBytes.length}) must be smaller than full (${fullBytes.length})`
    );

    const revalidated = await fetch(`${apiServer.baseUrl}/api/news/${id}/photo/thumb`, {
      headers: { Authorization: `Bearer ${student.token}`, 'If-None-Match': etag ?? '' },
    });
    assert.equal(revalidated.status, 304);
    assert.equal((await revalidated.text()).length, 0);

    const unknown = await fetch(
      `${apiServer.baseUrl}/api/news/${new mongoose.Types.ObjectId().toString()}/photo/thumb`,
      { headers: { Authorization: `Bearer ${student.token}` } }
    );
    assert.equal(unknown.status, 404);
    const anonymous = await fetch(`${apiServer.baseUrl}/api/news/${id}/photo/thumb`);
    assert.equal(anonymous.status, 401);
  });

  it('photo_route_unknown_or_malformed_id_404_and_no_token_401', async () => {
    const unknown = await fetch(
      `${apiServer.baseUrl}/api/news/${new mongoose.Types.ObjectId().toString()}/photo`,
      { headers: { Authorization: `Bearer ${student.token}` } }
    );
    assert.equal(unknown.status, 404);
    const malformed = await fetch(`${apiServer.baseUrl}/api/news/not-an-id/photo`, {
      headers: { Authorization: `Bearer ${student.token}` },
    });
    assert.equal(malformed.status, 404);
    const created = await createViaApi();
    const anonymous = await fetch(`${apiServer.baseUrl}/api/news/${created.body.news._id}/photo`);
    assert.equal(anonymous.status, 401);
  });

  it('photo_replacement_serves_new_bytes_immediately_and_delete_stops_serving', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;
    const before = await NewsItem.findById(id).lean();
    assert.ok(before);

    const replaced = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ photo: await tinyPngDataUrl() }) }
    );
    assert.equal(replaced.status, 200);
    const afterDoc = await NewsItem.findById(id).lean();
    assert.ok(afterDoc);
    assert.notEqual(afterDoc.photo, before.photo);

    const served = await fetch(`${apiServer.baseUrl}/api/news/${id}/photo`, {
      headers: { Authorization: `Bearer ${student.token}` },
    });
    assert.equal(served.status, 200);
    const servedBytes = Buffer.from(await served.arrayBuffer());
    assert.deepEqual(servedBytes, Buffer.from(afterDoc.photo.split(',')[1] ?? '', 'base64'));

    const deleted = await apiJson<{ message: string }>(
      apiServer.baseUrl,
      `/api/news/${id}`,
      admin.token,
      { method: 'DELETE' }
    );
    assert.equal(deleted.status, 200);
    const gone = await fetch(`${apiServer.baseUrl}/api/news/${id}/photo`, {
      headers: { Authorization: `Bearer ${student.token}` },
    });
    assert.equal(gone.status, 404);
    const detailGone = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/news/${id}`,
      student.token
    );
    assert.equal(detailGone.status, 404);
  });

  // ---- T015: PATCH matrix ----

  it('patch_omitting_photo_keeps_the_stored_photo', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;
    const before = await NewsItem.findById(id).lean();
    const patched = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ title: 'عنوان محدث' }) }
    );
    assert.equal(patched.status, 200);
    assert.equal(patched.body.news.title, 'عنوان محدث');
    const after = await NewsItem.findById(id).lean();
    assert.equal(after?.photo, before?.photo);
  });

  it('patch_photoUrl_submitted_as_photo_rejected_400', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;
    const res = await apiJson<ErrorBody>(apiServer.baseUrl, `/api/news/${id}`, admin.token, {
      method: 'PATCH',
      body: JSON.stringify({ photo: `/api/news/${id}/photo` }),
    });
    assert.equal(res.status, 400);
  });

  it('patch_photo_empty_string_or_null_rejected_400', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;
    for (const photo of ['', null]) {
      const res = await apiJson<ErrorBody>(apiServer.baseUrl, `/api/news/${id}`, admin.token, {
        method: 'PATCH',
        body: JSON.stringify({ photo }),
      });
      assert.equal(res.status, 400);
    }
  });

  it('patch_clearing_sourceUrl_on_excerpt_item_400_and_on_plain_item_succeeds', async () => {
    const excerpt = await createViaApi({ isExcerpt: true });
    const excerptId = excerpt.body.news._id;
    for (const sourceUrl of [null, '']) {
      const res = await apiJson<ErrorBody>(
        apiServer.baseUrl,
        `/api/news/${excerptId}`,
        admin.token,
        { method: 'PATCH', body: JSON.stringify({ sourceUrl }) }
      );
      assert.equal(res.status, 400);
    }
    const setExcerptWithoutSource = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/news/${excerptId}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ sourceUrl: null, isExcerpt: true }) }
    );
    assert.equal(setExcerptWithoutSource.status, 400);

    const plain = await createViaApi({ isExcerpt: false });
    const cleared = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${plain.body.news._id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ sourceUrl: '' }) }
    );
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.news.sourceUrl, '');
  });

  it('patch_empty_body_rejected_400', async () => {
    const created = await createViaApi();
    const res = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/news/${created.body.news._id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({}) }
    );
    assert.equal(res.status, 400);
  });

  it('patch_and_create_origin_key_has_no_effect_and_is_never_stored', async () => {
    const created = await createViaApi({ origin: 'fetch' });
    assert.equal(created.status, 201);
    const id = created.body.news._id;
    const createdDoc = await NewsItem.findById(id).lean();
    assert.ok(createdDoc);
    assert.ok(!('origin' in createdDoc));

    const patched = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ title: 'بعد التعديل', origin: 'manual' }) }
    );
    assert.equal(patched.status, 200);
    assert.ok(!('origin' in (patched.body.news as unknown as Record<string, unknown>)));
    const patchedDoc = await NewsItem.findById(id).lean();
    assert.ok(!('origin' in (patchedDoc as unknown as Record<string, unknown>)));
  });

  // ---- T016: canonical duplicates & source-exists ----

  it('source_exists_matches_canonical_variants', async () => {
    const created = await createViaApi({
      sourceUrl: 'https://www.facebook.com/share/p/ABC123/?fbclid=xyz&utm_source=fb',
    });
    assert.equal(created.status, 201);
    const variants = [
      'https://www.facebook.com/share/p/ABC123/?utm_medium=social&fbclid=other',
      'https://www.facebook.com/share/p/ABC123',
      'HTTPS://WWW.FACEBOOK.COM/share/ABC123/',
      'https://www.facebook.com/share/p/ABC123/',
    ];
    for (const url of variants) {
      const res = await apiJson<{ exists: boolean; existingId?: string }>(
        apiServer.baseUrl,
        `/api/news/source-exists?url=${encodeURIComponent(url)}`,
        admin.token
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.exists, true, `variant must match: ${url}`);
      assert.equal(res.body.existingId, created.body.news._id);
    }
    const other = await apiJson<{ exists: boolean }>(
      apiServer.baseUrl,
      `/api/news/source-exists?url=${encodeURIComponent('https://www.facebook.com/share/p/DIFFERENT/')}`,
      admin.token
    );
    assert.equal(other.body.exists, false);
  });

  it('source_exists_excludeId_suppresses_the_items_own_match', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;
    const url = encodeURIComponent('https://www.facebook.com/share/p/ABC123/');
    const withExclude = await apiJson<{ exists: boolean }>(
      apiServer.baseUrl,
      `/api/news/source-exists?url=${url}&excludeId=${id}`,
      admin.token
    );
    assert.equal(withExclude.body.exists, false);
    const withoutExclude = await apiJson<{ exists: boolean }>(
      apiServer.baseUrl,
      `/api/news/source-exists?url=${url}`,
      admin.token
    );
    assert.equal(withoutExclude.body.exists, true);
  });

  it('duplicateSource_flag_on_create_and_update_with_self_exclusion', async () => {
    const first = await createViaApi();
    assert.equal(first.body.news.duplicateSource, false);
    const duplicate = await createViaApi({
      title: 'نسخة مكررة المصدر',
      sourceUrl: 'https://www.facebook.com/share/ABC123?utm_campaign=x',
    });
    assert.equal(duplicate.status, 201);
    assert.equal(duplicate.body.news.duplicateSource, true);

    const selfUpdate = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${first.body.news._id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ summary: 'ملخص محدث' }) }
    );
    assert.equal(selfUpdate.body.news.duplicateSource, true);
    const lonely = await createViaApi({
      title: 'خبر وحيد',
      sourceUrl: 'https://www.facebook.com/share/p/UNIQUE1/',
    });
    const lonelyUpdate = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${lonely.body.news._id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ summary: 'ملخص وحيد محدث' }) }
    );
    assert.equal(lonelyUpdate.body.news.duplicateSource, false);
  });

  it('source_exists_validation_errors_400', async () => {
    const missing = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      '/api/news/source-exists',
      admin.token
    );
    assert.equal(missing.status, 400);
    const empty = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      '/api/news/source-exists?url=',
      admin.token
    );
    assert.equal(empty.status, 400);
    const badExclude = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/news/source-exists?url=${encodeURIComponent('https://www.facebook.com/share/p/ABC123/')}&excludeId=not-an-id`,
      admin.token
    );
    assert.equal(badExclude.status, 400);
    const overLength = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/news/source-exists?url=${encodeURIComponent(`https://www.facebook.com/${'a'.repeat(2049)}`)}`,
      admin.token
    );
    assert.equal(overLength.status, 400);
  });

  // ---- T017: stored XSS payloads stay inert plain text ----

  it('script_payloads_stored_and_returned_verbatim_as_plain_text', async () => {
    const payloadTitle = '<script>alert("xss-title")</script>';
    const payloadSummary = '<img src=x onerror=alert("xss-summary")>';
    const payloadBody = '<svg onload=alert("xss-body")>نص عادي';
    const created = await createViaApi({
      title: payloadTitle,
      summary: payloadSummary,
      body: payloadBody,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.news.title, payloadTitle);
    assert.equal(created.body.news.body, payloadBody);

    const list = await apiJson<NewsListBody>(apiServer.baseUrl, '/api/news', student.token);
    assert.equal(list.body.news[0]?.title, payloadTitle);
    assert.equal(list.body.news[0]?.summary, payloadSummary);
    const detail = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${created.body.news._id}`,
      student.token
    );
    assert.equal(detail.body.news.body, payloadBody);
  });

  // ---- T018: image safety ----

  it('image_that_fails_to_decode_is_rejected_400', async () => {
    const notAnImage = toDataUrl(Buffer.from('this is not an image at all'), 'image/jpeg');
    const res = await createViaApi({ photo: notAnImage });
    assert.equal(res.status, 400);
  });

  it('image_format_mismatch_with_declared_type_is_rejected_400', async () => {
    const pngBytesDeclaredJpeg = (await tinyPngDataUrl()).replace(
      'data:image/png',
      'data:image/jpeg'
    );
    const res = await createViaApi({ photo: pngBytesDeclaredJpeg });
    assert.equal(res.status, 400);
  });

  it('image_exceeding_max_dimension_is_rejected_400', async () => {
    const wide = await sharp({
      create: { width: 8193, height: 1, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .jpeg()
      .toBuffer();
    const res = await createViaApi({ photo: toDataUrl(wide, 'image/jpeg') });
    assert.equal(res.status, 400);
  });

  it('image_exceeding_max_pixels_is_rejected_400', async () => {
    const huge = await sharp({
      create: { width: 7000, height: 6000, channels: 3, background: { r: 9, g: 9, b: 9 } },
    })
      .jpeg()
      .toBuffer();
    const res = await createViaApi({ photo: toDataUrl(huge, 'image/jpeg') });
    assert.equal(res.status, 400);
  });

  it('image_exceeding_max_frames_is_rejected_400', async () => {
    const animated = await animatedWebpDataUrl(105);
    const res = await createViaApi({ photo: animated });
    assert.equal(res.status, 400);
  });

  it('exif_bearing_photo_is_stored_reencoded_as_jpeg_with_metadata_stripped', async () => {
    const created = await createViaApi({ photo: await exifJpegDataUrl() });
    assert.equal(created.status, 201);
    const stored = await NewsItem.findById(created.body.news._id).lean();
    assert.ok(stored);
    assert.ok(stored.photo.startsWith('data:image/jpeg;base64,'));
    const storedBytes = Buffer.from(stored.photo.split(',')[1] ?? '', 'base64');
    const metadata = await sharp(storedBytes).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.equal(metadata.exif, undefined);
  });

  it('photo_whose_reencoded_result_exceeds_the_cap_is_rejected_400', async () => {
    const width = 1600;
    const height = 1600;
    const raw = Buffer.alloc(width * height * 3);
    for (let index = 0; index < raw.length; index += 1) {
      raw[index] = Math.floor(Math.random() * 256);
    }
    const noisyWebp = await sharp(raw, { raw: { width, height, channels: 3 } })
      .webp({ quality: 10 })
      .toBuffer();
    const dataUrl = toDataUrl(noisyWebp, 'image/webp');
    assert.ok(dataUrl.length < 1_400_000, 'fixture input must pass the Zod length cap');
    const res = await createViaApi({ photo: dataUrl });
    assert.equal(res.status, 400);
    assert.equal(await NewsItem.countDocuments({}), 0);
  });

  // ---- T019: audit records ----

  it('create_update_delete_each_write_one_success_audit_record', async () => {
    const created = await createViaApi();
    const id = created.body.news._id;

    let records = await NewsAuditRecord.find({}).lean();
    assert.equal(records.length, 1);
    assert.equal(records[0]?.action, 'create');
    assert.equal(records[0]?.result, 'success');
    assert.equal(records[0]?.actor.userId.toString(), admin.id);
    assert.equal(records[0]?.actor.role, 'admin');
    assert.equal(records[0]?.itemId?.toString(), id);
    assert.equal(
      records[0]?.sourceKey,
      computeSourceKey('https://www.facebook.com/share/p/ABC123/')
    );
    assert.ok(records[0]?.timestamp instanceof Date);

    const patched = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ title: 'عنوان بعد التعديل' }) }
    );
    assert.equal(patched.status, 200);
    records = await NewsAuditRecord.find({}).sort({ timestamp: 1, _id: 1 }).lean();
    assert.equal(records.length, 2);
    const updateRecord = records[1];
    assert.equal(updateRecord?.action, 'update');
    assert.equal(updateRecord?.result, 'success');
    assert.deepEqual(updateRecord?.changedFields, ['title']);
    assert.ok(!JSON.stringify(updateRecord).includes('data:image'));

    const deleted = await apiJson<{ message: string }>(
      apiServer.baseUrl,
      `/api/news/${id}`,
      admin.token,
      { method: 'DELETE' }
    );
    assert.equal(deleted.status, 200);
    records = await NewsAuditRecord.find({}).sort({ timestamp: 1, _id: 1 }).lean();
    assert.equal(records.length, 3);
    assert.equal(records[2]?.action, 'delete');
    assert.equal(records[2]?.result, 'success');
    assert.equal(records[2]?.itemId?.toString(), id);
  });

  it('validation_failed_create_writes_a_validation_error_audit_record', async () => {
    const res = await apiJson<ErrorBody>(apiServer.baseUrl, '/api/news', admin.token, {
      method: 'POST',
      body: JSON.stringify({ title: '' }),
    });
    assert.equal(res.status, 400);
    const records = await NewsAuditRecord.find({}).lean();
    assert.equal(records.length, 1);
    assert.equal(records[0]?.action, 'create');
    assert.equal(records[0]?.result, 'validation_error');
    assert.equal(records[0]?.itemId, null);
  });

  it('forbidden_mutation_attempt_writes_a_forbidden_audit_record', async () => {
    const res = await apiJson<ErrorBody>(apiServer.baseUrl, '/api/news', dean.token, {
      method: 'POST',
      body: JSON.stringify(await validPayload()),
    });
    assert.equal(res.status, 403);
    const records = await NewsAuditRecord.find({}).lean();
    assert.equal(records.length, 1);
    assert.equal(records[0]?.action, 'create');
    assert.equal(records[0]?.result, 'forbidden');
    assert.equal(records[0]?.actor.userId.toString(), dean.id);
    assert.equal(records[0]?.actor.role, 'dean');
  });

  it('not_found_update_and_delete_write_not_found_audit_records', async () => {
    const unknownId = new mongoose.Types.ObjectId().toString();
    const patch = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/news/${unknownId}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ title: 'غير موجود' }) }
    );
    assert.equal(patch.status, 404);
    const del = await apiJson<ErrorBody>(apiServer.baseUrl, `/api/news/${unknownId}`, admin.token, {
      method: 'DELETE',
    });
    assert.equal(del.status, 404);

    const records = await NewsAuditRecord.find({}).sort({ _id: 1 }).lean();
    assert.equal(records.length, 2);
    assert.equal(records[0]?.action, 'update');
    assert.equal(records[0]?.result, 'not_found');
    assert.equal(records[0]?.itemId?.toString(), unknownId);
    assert.equal(records[1]?.action, 'delete');
    assert.equal(records[1]?.result, 'not_found');
  });

  // ======================================================================
  // Phase N-1: Link Fetch Service (fetch-preview) — T028–T032.
  // All HTTP-level tests run against a fetch service whose resolver and
  // transport seams are stubbed (installed via setNewsFetchServiceForTests);
  // no live network is ever touched. Abuse-control internals are tested at
  // service level with fresh factory instances and injected small limits.
  // ======================================================================

  interface FetchWarningBody {
    code: string;
    message: string;
  }

  interface FetchPreviewBody {
    title: string;
    summary: string;
    body: string;
    date: string | null;
    photo: string | null;
    sourceUrl: string;
    isExcerpt: boolean;
    warnings: FetchWarningBody[];
  }

  interface FetchResponseBody {
    preview?: FetchPreviewBody;
    message?: string;
    code?: string;
  }

  interface StubRoute {
    status?: number;
    headers?: Record<string, string>;
    body: Buffer | string;
    delayMs?: number;
  }

  const PUBLIC_RESOLVER: NewsFetchResolveHost = async (_hostname: string) => ['157.240.0.35'];
  const FETCH_PHOTO_URL = 'https://scontent.fcai1-1.fna.fbcdn.net/v/t39/photo1.jpg';
  const FETCH_PHOTO_URL_2 = 'https://scontent.fcai1-1.fna.fbcdn.net/v/t39/photo2.png';

  function escapeAttr(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function ogHtml(options: {
    title?: string;
    description?: string;
    image?: string;
    images?: string[];
    siteName?: string;
    publishedTime?: string;
  }): string {
    const tags: string[] = [];
    if (options.title !== undefined) {
      tags.push(`<meta property="og:title" content="${escapeAttr(options.title)}">`);
    }
    if (options.description !== undefined) {
      tags.push(`<meta property="og:description" content="${escapeAttr(options.description)}">`);
    }
    const images = options.images ?? (options.image ? [options.image] : []);
    for (const image of images) {
      tags.push(`<meta property="og:image" content="${escapeAttr(image)}">`);
    }
    if (options.siteName !== undefined) {
      tags.push(`<meta property="og:site_name" content="${escapeAttr(options.siteName)}">`);
    }
    if (options.publishedTime !== undefined) {
      tags.push(
        `<meta property="article:published_time" content="${escapeAttr(options.publishedTime)}">`
      );
    }
    return `<!doctype html><html><head>${tags.join('\n')}</head><body>post</body></html>`;
  }

  function makeStubTransport(
    routes: Map<string, StubRoute | Error>,
    calls: string[]
  ): NewsFetchTransport {
    return async (request) => {
      calls.push(request.url.href);
      const route = routes.get(request.url.href);
      if (!route) {
        throw new Error(`no stub route for ${request.url.href}`);
      }
      if (route instanceof Error) {
        throw route;
      }
      if (route.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, route.delayMs));
      }
      return {
        status: route.status ?? 200,
        headers: route.headers ?? { 'content-type': 'text/html; charset=utf-8' },
        body: typeof route.body === 'string' ? Buffer.from(route.body, 'utf8') : route.body,
      };
    };
  }

  function installFetchService(options: {
    routes?: Map<string, StubRoute | Error>;
    calls?: string[];
    resolveHost?: NewsFetchResolveHost;
    limits?: Partial<NewsFetchLimits>;
    transport?: NewsFetchTransport;
  }): { calls: string[] } {
    const calls = options.calls ?? [];
    const service = createNewsFetchService({
      resolveHost: options.resolveHost ?? PUBLIC_RESOLVER,
      transport: options.transport ?? makeStubTransport(options.routes ?? new Map(), calls),
      ...(options.limits ? { limits: options.limits } : {}),
    });
    setNewsFetchServiceForTests(service);
    return { calls };
  }

  async function postPreview(url: string, token: string = admin.token) {
    return apiJson<FetchResponseBody>(apiServer.baseUrl, '/api/news/fetch-preview', token, {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  }

  function warningCodes(preview: FetchPreviewBody): string[] {
    return preview.warnings.map((warning) => warning.code);
  }

  function tinyJpegBuffer(): Buffer {
    return Buffer.from(tinyPhoto.split(',')[1] ?? '', 'base64');
  }

  function jpegPhotoRoute(overrides: Partial<StubRoute> = {}): StubRoute {
    return { headers: { 'content-type': 'image/jpeg' }, body: tinyJpegBuffer(), ...overrides };
  }

  const USABLE_BODY = 'نص المنشور الكامل الذي يصف النشاط التطوعي بالتفصيل الكافي للنشر على المنصة';

  // ---- T028: the five launch posts as OG fixtures ----
  //
  // CORRECTED PAIRING (verified live by the coordinator): the labels in the
  // research §2 date-signal table are ROTATED relative to the URLs — the
  // mapping below is the verified one and supersedes that table's labels:
  //   share/p/1JSGmP8dew/  → medical caravan «قافلة طبية شاملة», 2026-11-15
  //   share/1A1bE8R9BR/    → «أيادي مصر» crafts fair, 2026-10-25
  //   share/152BGEFJhse/   → World Heart Day, 2026-10-05
  //   share/p/1AVcv5pfRD   → World Diabetes Day, 2026-11-14
  //   share/p/1A9ewi6Kun   → AI / safe-technology forum, 2026-11-19
  // M-03: each post's known date was established from its DISPLAYED date
  // during the concept harvest, NOT from a machine-readable OG field — so
  // most fixtures carry no date signal and must surface DATE_MISSING; one
  // fixture (Heart Day) carries article:published_time to prove the
  // machine-readable date path when it exists.

  const LAUNCH_POSTS: {
    url: string;
    title: string;
    description: string;
    photoUrl: string;
    publishedTime?: string;
    knownDate: string;
  }[] = [
    {
      url: 'https://www.facebook.com/share/p/1JSGmP8dew/',
      title: 'قافلة طبية شاملة',
      description:
        'نظمت الجامعة قافلة طبية شاملة لخدمة أهالي القرى المجاورة بمشاركة طلاب وأطباء كلية الطب البشري',
      photoUrl: 'https://scontent.fcai1-1.fna.fbcdn.net/v/t39/caravan.jpg',
      knownDate: '2026-11-15',
    },
    {
      url: 'https://www.facebook.com/share/1A1bE8R9BR/',
      title: 'معرض أيادي مصر للحرف اليدوية',
      description:
        'شارك متطوعو الجامعة في معرض أيادي مصر لدعم الحرف اليدوية والمنتجات التراثية وأصحاب المشروعات الصغيرة',
      photoUrl: 'https://scontent.fcai1-1.fna.fbcdn.net/v/t39/crafts.jpg',
      knownDate: '2026-10-25',
    },
    {
      url: 'https://www.facebook.com/share/152BGEFJhse/',
      title: 'اليوم العالمي للقلب',
      description:
        'أطلقت الجامعة فعاليات اليوم العالمي للقلب للتوعية بصحة القلب والوقاية من أمراض القلب والشرايين',
      photoUrl: 'https://scontent.fcai1-1.fna.fbcdn.net/v/t39/heart.jpg',
      publishedTime: '2026-10-05T08:00:00.000Z',
      knownDate: '2026-10-05',
    },
    {
      url: 'https://www.facebook.com/share/p/1AVcv5pfRD',
      title: 'اليوم العالمي للسكري',
      description:
        'نظمت الجامعة فعاليات اليوم العالمي للسكري للكشف المبكر والتوعية بطرق الوقاية من مرض السكري وعلاجه',
      photoUrl: 'https://scontent.fcai1-1.fna.fbcdn.net/v/t39/diabetes.jpg',
      knownDate: '2026-11-14',
    },
    {
      url: 'https://www.facebook.com/share/p/1A9ewi6Kun',
      title: 'ملتقى الذكاء الاصطناعي والتكنولوجيا الآمنة',
      description:
        'استضافت الجامعة ملتقى الذكاء الاصطناعي والتكنولوجيا الآمنة بمشاركة خبراء وطلاب من مختلف كليات الجامعة',
      photoUrl: 'https://scontent.fcai1-1.fna.fbcdn.net/v/t39/ai-forum.jpg',
      knownDate: '2026-11-19',
    },
  ];

  it('five_launch_posts_fetch_with_verified_pairing_and_dates', async () => {
    const routes = new Map<string, StubRoute | Error>();
    for (const post of LAUNCH_POSTS) {
      routes.set(post.url, {
        body: ogHtml({
          title: post.title,
          description: post.description,
          image: post.photoUrl,
          ...(post.publishedTime ? { publishedTime: post.publishedTime } : {}),
        }),
      });
      routes.set(post.photoUrl, jpegPhotoRoute());
    }
    installFetchService({ routes });

    for (const post of LAUNCH_POSTS) {
      const res = await postPreview(post.url);
      assert.equal(res.status, 200, `preview must succeed for ${post.url}`);
      const preview = res.body.preview;
      assert.ok(preview);
      assert.equal(preview.title, post.title);
      assert.equal(preview.body, post.description);
      assert.equal(preview.isExcerpt, true);
      assert.equal(preview.sourceUrl, post.url);
      assert.ok(preview.photo?.startsWith('data:image/jpeg;base64,'), 'photo must be stored-format');
      if (post.publishedTime) {
        // The one fixture WITH a machine-readable date signal: the fetched
        // instant converts to its Africa/Cairo day at UTC noon.
        assert.equal(preview.date, `${post.knownDate}T12:00:00.000Z`);
        assert.ok(!warningCodes(preview).includes('DATE_MISSING'));
      } else {
        // M-03: the known date exists only as the post's displayed date, so
        // the preview carries no date and the admin enters it manually.
        assert.equal(preview.date, null);
        assert.ok(warningCodes(preview).includes('DATE_MISSING'));
      }
    }
  });


  // ---- T029: failure taxonomy ----

  it('fetch_full_success_has_no_warnings', async () => {
    const url = 'https://www.facebook.com/share/p/FULL200/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'عنوان مكتمل',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    const preview = res.body.preview;
    assert.ok(preview);
    assert.deepEqual(preview.warnings, []);
    assert.equal(preview.title, 'عنوان مكتمل');
    assert.equal(preview.body, USABLE_BODY);
    assert.equal(preview.date, '2026-11-19T12:00:00.000Z');
    assert.ok(preview.photo?.startsWith('data:image/jpeg;base64,'));
    assert.equal(preview.sourceUrl, url);
    assert.equal(preview.isExcerpt, true);
    assert.ok(preview.summary.length > 0 && preview.summary.length <= 300);
  });

  it('fetch_excerpt_success_trims_trailing_ellipsis_and_flags_excerpt', async () => {
    const url = 'https://www.facebook.com/share/p/EXCERPT1/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'خبر مقتطف',
            description: `${USABLE_BODY}…`,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.body, USABLE_BODY);
    assert.equal(res.body.preview?.isExcerpt, true);
  });

  it('fetch_success_after_redirect_uses_the_final_url_as_source', async () => {
    const shareUrl = 'https://www.facebook.com/share/p/REDIR200/';
    const canonicalUrl = 'https://www.facebook.com/MNUUniversity/posts/9988776655/';
    const routes = new Map<string, StubRoute | Error>([
      [shareUrl, { status: 302, headers: { location: canonicalUrl }, body: '' }],
      [
        canonicalUrl,
        {
          body: ogHtml({
            title: 'خبر بعد إعادة التوجيه',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    const { calls } = installFetchService({ routes });
    const res = await postPreview(shareUrl);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.sourceUrl, canonicalUrl);
    assert.deepEqual(calls, [shareUrl, canonicalUrl, FETCH_PHOTO_URL]);
  });

  it('fetch_missing_photo_returns_200_with_PHOTO_MISSING', async () => {
    const url = 'https://www.facebook.com/share/p/NOPHOTO1/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'خبر بلا صورة',
            description: USABLE_BODY,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.photo, null);
    assert.deepEqual(warningCodes(res.body.preview as FetchPreviewBody), ['PHOTO_MISSING']);
  });

  it('fetch_missing_date_returns_200_with_DATE_MISSING', async () => {
    const url = 'https://www.facebook.com/share/p/NODATE11/';
    const routes = new Map<string, StubRoute | Error>([
      [url, { body: ogHtml({ title: 'خبر بلا تاريخ', description: USABLE_BODY, image: FETCH_PHOTO_URL }) }],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.date, null);
    assert.deepEqual(warningCodes(res.body.preview as FetchPreviewBody), ['DATE_MISSING']);
  });

  it('fetch_login_wall_on_http_200_returns_422_FETCH_BLOCKED', async () => {
    const url = 'https://www.facebook.com/share/p/WALLED11/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'Facebook',
            description: 'Log in to Facebook to continue and see this post content',
          }),
        },
      ],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'FETCH_BLOCKED');
    assert.ok((res.body.message ?? '').length > 0);
  });

  it('fetch_redirect_to_login_path_returns_422_FETCH_BLOCKED', async () => {
    const url = 'https://www.facebook.com/share/p/TOLOGIN1/';
    const loginUrl = 'https://www.facebook.com/login/?next=%2Fshare%2Fp%2FTOLOGIN1%2F';
    const routes = new Map<string, StubRoute | Error>([
      [url, { status: 302, headers: { location: loginUrl }, body: '' }],
      [loginUrl, { body: ogHtml({ title: 'تسجيل الدخول', description: USABLE_BODY }) }],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'FETCH_BLOCKED');
  });

  it('fetch_non_facebook_urls_return_400_NOT_FACEBOOK_without_any_network_call', async () => {
    const { calls } = installFetchService({ routes: new Map() });
    const badUrls = [
      'https://example.com/share/p/ABC123/',
      'http://www.facebook.com/share/p/ABC123/',
      'https://www.facebook.com/l.php?u=https%3A%2F%2Fexample.com',
      'https://www.facebook.com/about',
      'https://facebook.com.evil.example/share/p/ABC123/',
      'not-a-url',
    ];
    for (const badUrl of badUrls) {
      const res = await postPreview(badUrl);
      assert.equal(res.status, 400, `must be 400 for ${badUrl}`);
      assert.equal(res.body.code, 'NOT_FACEBOOK');
    }
    assert.deepEqual(calls, []);
  });

  it('fetch_page_with_neither_usable_title_nor_body_returns_422_NO_DATA', async () => {
    const url = 'https://www.facebook.com/share/p/EMPTY111/';
    const routes = new Map<string, StubRoute | Error>([[url, { body: ogHtml({}) }]]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'NO_DATA');
  });

  it('fetch_deadline_expiry_returns_422_TIMEOUT', async () => {
    const url = 'https://www.facebook.com/share/p/SLOWPOST/';
    const calls: string[] = [];
    const service = createNewsFetchService({
      resolveHost: PUBLIC_RESOLVER,
      transport: makeStubTransport(
        new Map<string, StubRoute | Error>([
          [url, { body: ogHtml({ title: 'بطيء', description: USABLE_BODY }), delayMs: 300 }],
        ]),
        calls
      ),
      limits: { deadlineMs: 50 },
    });
    await assert.rejects(service.fetchPreview(url, { id: admin.id }), (error: unknown) => {
      assert.ok(error instanceof NewsFetchError);
      assert.equal(error.code, 'TIMEOUT');
      assert.equal(error.statusCode, 422);
      return true;
    });
  });

  it('fetch_transport_throw_returns_422_NETWORK_ERROR_never_500', async () => {
    const url = 'https://www.facebook.com/share/p/NETFAIL1/';
    const routes = new Map<string, StubRoute | Error>([[url, new Error('socket hang up')]]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 422);
    assert.notEqual(res.status, 500);
    assert.equal(res.body.code, 'NETWORK_ERROR');
  });

  it('fetch_photo_wrong_content_type_returns_200_with_PHOTO_INVALID', async () => {
    const url = 'https://www.facebook.com/share/p/BADCTYPE/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'صورة بنوع خاطئ',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, { headers: { 'content-type': 'text/html' }, body: '<html>nope</html>' }],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.photo, null);
    assert.deepEqual(warningCodes(res.body.preview as FetchPreviewBody), ['PHOTO_INVALID']);
  });

  it('fetch_undecodable_photo_returns_200_with_PHOTO_INVALID', async () => {
    const url = 'https://www.facebook.com/share/p/BADBYTES/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'صورة تالفة',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute({ body: Buffer.from('these bytes are not a jpeg image') })],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.photo, null);
    assert.deepEqual(warningCodes(res.body.preview as FetchPreviewBody), ['PHOTO_INVALID']);
  });

  it('fetch_photo_reencode_over_cap_returns_200_with_PHOTO_TOO_LARGE', async () => {
    const width = 1600;
    const height = 1600;
    const raw = Buffer.alloc(width * height * 3);
    for (let index = 0; index < raw.length; index += 1) {
      raw[index] = Math.floor(Math.random() * 256);
    }
    const noisyWebp = await sharp(raw, { raw: { width, height, channels: 3 } })
      .webp({ quality: 10 })
      .toBuffer();
    const url = 'https://www.facebook.com/share/p/BIGPHOTO/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'صورة ضخمة',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, { headers: { 'content-type': 'image/webp' }, body: noisyWebp }],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.photo, null);
    assert.deepEqual(warningCodes(res.body.preview as FetchPreviewBody), ['PHOTO_TOO_LARGE']);
  });

  // ---- T030: SSRF ----

  it('ssrf_redirect_to_non_facebook_host_blocked_and_target_never_requested', async () => {
    const url = 'https://www.facebook.com/share/p/EVILREDIR/';
    const target = 'https://evil.example.com/steal';
    const routes = new Map<string, StubRoute | Error>([
      [url, { status: 302, headers: { location: target }, body: '' }],
      [target, { body: ogHtml({ title: 'مسروق', description: USABLE_BODY }) }],
    ]);
    const { calls } = installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'FETCH_BLOCKED');
    assert.deepEqual(calls, [url]);
  });

  it('ssrf_resolver_returning_private_address_blocked_before_any_request', async () => {
    const url = 'https://www.facebook.com/share/p/PRIVATEIP/';
    for (const addresses of [['192.168.1.1'], ['::1'], ['157.240.0.35', '10.0.0.7']]) {
      const calls: string[] = [];
      installFetchService({
        routes: new Map([[url, { body: ogHtml({ title: 'x', description: USABLE_BODY }) }]]),
        calls,
        resolveHost: async () => addresses,
      });
      const res = await postPreview(url);
      assert.equal(res.status, 422, `addresses ${addresses.join(',')} must be blocked`);
      assert.equal(res.body.code, 'FETCH_BLOCKED');
      assert.deepEqual(calls, []);
    }
  });

  it('ssrf_photo_url_on_non_fbcdn_host_rejected_and_never_fetched', async () => {
    const url = 'https://www.facebook.com/share/p/BADPHOST/';
    const evilPhoto = 'https://evil.example.com/photo.jpg';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'صورة من مضيف غريب',
            description: USABLE_BODY,
            image: evilPhoto,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [evilPhoto, jpegPhotoRoute()],
    ]);
    const { calls } = installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.photo, null);
    assert.ok(warningCodes(res.body.preview as FetchPreviewBody).includes('PHOTO_INVALID'));
    assert.deepEqual(calls, [url]);
  });

  it('ssrf_more_than_three_redirect_hops_returns_FETCH_BLOCKED', async () => {
    const hop = (id: string): string => `https://www.facebook.com/share/p/${id}/`;
    const routes = new Map<string, StubRoute | Error>([
      [hop('HOP0AAAA'), { status: 302, headers: { location: hop('HOP1AAAA') }, body: '' }],
      [hop('HOP1AAAA'), { status: 302, headers: { location: hop('HOP2AAAA') }, body: '' }],
      [hop('HOP2AAAA'), { status: 302, headers: { location: hop('HOP3AAAA') }, body: '' }],
      [hop('HOP3AAAA'), { status: 302, headers: { location: hop('HOP4AAAA') }, body: '' }],
      [hop('HOP4AAAA'), { body: ogHtml({ title: 'بعيد', description: USABLE_BODY }) }],
    ]);
    const { calls } = installFetchService({ routes });
    const res = await postPreview(hop('HOP0AAAA'));
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'FETCH_BLOCKED');
    assert.deepEqual(calls, [hop('HOP0AAAA'), hop('HOP1AAAA'), hop('HOP2AAAA'), hop('HOP3AAAA')]);
  });

  // ---- T031: extraction rules ----

  it('extraction_generic_title_variants_derive_headline_from_description_first_line', async () => {
    const headline = 'العنوان المستخرج من سطر الوصف الأول';
    const description = `${headline}\n${USABLE_BODY}`;
    const variants: { name: string; html: string }[] = [
      { name: 'empty title', html: ogHtml({ title: '', description, image: FETCH_PHOTO_URL, publishedTime: '2026-11-19T09:00:00.000Z' }) },
      { name: 'Facebook title', html: ogHtml({ title: 'Facebook', description, image: FETCH_PHOTO_URL, publishedTime: '2026-11-19T09:00:00.000Z' }) },
      {
        name: 'title equals site name',
        html: ogHtml({
          title: 'صفحة الجامعة الرسمية',
          siteName: 'صفحة الجامعة الرسمية',
          description,
          image: FETCH_PHOTO_URL,
          publishedTime: '2026-11-19T09:00:00.000Z',
        }),
      },
    ];
    for (const [index, variant] of variants.entries()) {
      const url = `https://www.facebook.com/share/p/GENERIC${index}/`;
      const routes = new Map<string, StubRoute | Error>([
        [url, { body: variant.html }],
        [FETCH_PHOTO_URL, jpegPhotoRoute()],
      ]);
      installFetchService({ routes });
      const res = await postPreview(url);
      assert.equal(res.status, 200, variant.name);
      assert.equal(res.body.preview?.title, headline, variant.name);
    }
  });

  it('extraction_non_generic_title_used_as_is', async () => {
    const url = 'https://www.facebook.com/share/p/REALTTL1/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'عنوان حقيقي للمنشور',
            description: `سطر أول مختلف تماماً\n${USABLE_BODY}`,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.title, 'عنوان حقيقي للمنشور');
  });

  it('extraction_multiple_og_images_use_the_first_in_document_order', async () => {
    const url = 'https://www.facebook.com/share/p/TWOIMGS1/';
    const pngBuffer = Buffer.from((await tinyPngDataUrl()).split(',')[1] ?? '', 'base64');
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'صورتان',
            description: USABLE_BODY,
            images: [FETCH_PHOTO_URL, FETCH_PHOTO_URL_2],
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
      [FETCH_PHOTO_URL_2, { headers: { 'content-type': 'image/png' }, body: pngBuffer }],
    ]);
    const { calls } = installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.ok(res.body.preview?.photo);
    assert.ok(calls.includes(FETCH_PHOTO_URL));
    assert.ok(!calls.includes(FETCH_PHOTO_URL_2));
  });

  it('extraction_title_over_200_chars_truncated_with_TITLE_TRUNCATED', async () => {
    const url = 'https://www.facebook.com/share/p/LONGTTL1/';
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'ع'.repeat(250),
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.title.length, 200);
    assert.deepEqual(warningCodes(res.body.preview as FetchPreviewBody), ['TITLE_TRUNCATED']);
  });

  it('extraction_short_title_warns_TITLE_MISSING_and_short_body_warns_BODY_MISSING', async () => {
    const shortTitleUrl = 'https://www.facebook.com/share/p/SHRTTTL1/';
    const shortBodyUrl = 'https://www.facebook.com/share/p/SHRTBDY1/';
    const routes = new Map<string, StubRoute | Error>([
      [
        shortTitleUrl,
        {
          body: ogHtml({
            title: 'اب',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [
        shortBodyUrl,
        {
          body: ogHtml({
            title: 'عنوان صالح تماماً',
            description: 'نص قصير',
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });

    const shortTitle = await postPreview(shortTitleUrl);
    assert.equal(shortTitle.status, 200);
    assert.equal(shortTitle.body.preview?.title, '');
    assert.deepEqual(warningCodes(shortTitle.body.preview as FetchPreviewBody), ['TITLE_MISSING']);

    const shortBody = await postPreview(shortBodyUrl);
    assert.equal(shortBody.status, 200);
    assert.equal(shortBody.body.preview?.body, '');
    assert.equal(shortBody.body.preview?.summary, '');
    assert.deepEqual(warningCodes(shortBody.body.preview as FetchPreviewBody), ['BODY_MISSING']);
  });

  it('extraction_spaceless_body_derives_summary_by_hard_truncate', async () => {
    const url = 'https://www.facebook.com/share/p/NOSPACES/';
    const spacelessBody = `https://www.facebook.com/${'a'.repeat(400)}`;
    const routes = new Map<string, StubRoute | Error>([
      [
        url,
        {
          body: ogHtml({
            title: 'رابط طويل بلا مسافات',
            description: spacelessBody,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    const summary = res.body.preview?.summary ?? '';
    assert.ok(summary.length > 0, 'summary must never be empty for a non-empty body');
    assert.ok(summary.length <= 300);
    assert.equal(summary.length, 300);
  });

  it('extraction_strips_control_and_bidi_characters_and_tolerates_attribute_order', async () => {
    const url = 'https://www.facebook.com/share/p/BIDICLN1/';
    const html =
      '<html><head>' +
      '<meta content="عنوان&#x202E; الخبر&#x07;" property="og:title">' +
      '<meta property="og:description" content="نص&#x2066; المنشور الكامل الذي يحتوي على تفاصيل كافية للنشر">' +
      `<meta property="og:image" content="${FETCH_PHOTO_URL}">` +
      '<meta property="article:published_time" content="2026-11-19T09:00:00.000Z">' +
      '</head><body></body></html>';
    const routes = new Map<string, StubRoute | Error>([
      [url, { body: html }],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });
    const res = await postPreview(url);
    assert.equal(res.status, 200);
    assert.equal(res.body.preview?.title, 'عنوان الخبر');
    assert.equal(
      res.body.preview?.body,
      'نص المنشور الكامل الذي يحتوي على تفاصيل كافية للنشر'
    );
  });

  it('extraction_fetched_instant_converts_to_africa_cairo_calendar_day', async () => {
    const lateUrl = 'https://www.facebook.com/share/p/CAIROLATE/';
    const earlyUrl = 'https://www.facebook.com/share/p/CAIROEARLY/';
    const routes = new Map<string, StubRoute | Error>([
      [
        lateUrl,
        {
          body: ogHtml({
            title: 'بعد منتصف الليل بالقاهرة',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-14T22:30:00.000Z',
          }),
        },
      ],
      [
        earlyUrl,
        {
          body: ogHtml({
            title: 'قبل منتصف الليل بالقاهرة',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-14T21:30:00.000Z',
          }),
        },
      ],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });
    const late = await postPreview(lateUrl);
    assert.equal(late.status, 200);
    assert.equal(late.body.preview?.date, '2026-11-15T12:00:00.000Z');
    const early = await postPreview(earlyUrl);
    assert.equal(early.status, 200);
    assert.equal(early.body.preview?.date, '2026-11-14T12:00:00.000Z');
  });

  // ---- T032: persistence & abuse controls ----

  it('fetch_previews_never_persist_or_modify_news_items', async () => {
    const created = await createViaApi();
    assert.equal(created.status, 201);
    const snapshot = async (): Promise<string> =>
      JSON.stringify(await NewsItem.find({}).sort({ _id: 1 }).lean());
    const before = await snapshot();

    const okUrl = 'https://www.facebook.com/share/p/PERSISTOK/';
    const partialUrl = 'https://www.facebook.com/share/p/PERSISTPART/';
    const failUrl = 'https://www.facebook.com/share/p/PERSISTFAIL/';
    const routes = new Map<string, StubRoute | Error>([
      [
        okUrl,
        {
          body: ogHtml({
            title: 'معاينة ناجحة',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [partialUrl, { body: ogHtml({ title: 'معاينة جزئية', description: USABLE_BODY }) }],
      [failUrl, { body: ogHtml({}) }],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });

    assert.equal((await postPreview(okUrl)).status, 200);
    assert.equal((await postPreview(partialUrl)).status, 200);
    assert.equal((await postPreview(failUrl)).status, 422);

    assert.equal(await NewsItem.countDocuments({}), 1);
    assert.equal(await snapshot(), before);
  });

  it('fetch_attempts_write_audit_records_success_fetch_failed_and_forbidden', async () => {
    const okUrl = 'https://www.facebook.com/share/p/AUDITOK11/';
    const failUrl = 'https://www.facebook.com/share/p/AUDITFAIL/';
    const routes = new Map<string, StubRoute | Error>([
      [
        okUrl,
        {
          body: ogHtml({
            title: 'تدقيق ناجح',
            description: USABLE_BODY,
            image: FETCH_PHOTO_URL,
            publishedTime: '2026-11-19T09:00:00.000Z',
          }),
        },
      ],
      [failUrl, { body: ogHtml({}) }],
      [FETCH_PHOTO_URL, jpegPhotoRoute()],
    ]);
    installFetchService({ routes });

    assert.equal((await postPreview(okUrl)).status, 200);
    assert.equal((await postPreview(failUrl)).status, 422);
    assert.equal((await postPreview(okUrl, dean.token)).status, 403);

    const records = await NewsAuditRecord.find({ action: 'fetch_preview' })
      .sort({ _id: 1 })
      .lean();
    assert.equal(records.length, 3);
    assert.equal(records[0]?.result, 'success');
    assert.equal(records[0]?.itemId, null);
    assert.equal(records[0]?.sourceKey, computeSourceKey(okUrl));
    assert.equal(records[0]?.actor.userId.toString(), admin.id);
    assert.equal(records[1]?.result, 'fetch_failed');
    assert.equal(records[1]?.sourceKey, computeSourceKey(failUrl));
    assert.equal(records[2]?.result, 'forbidden');
    assert.equal(records[2]?.actor.userId.toString(), dean.id);
    assert.equal(records[2]?.actor.role, 'dean');
  });

  it('abuse_per_admin_rate_limit_returns_429_arabic', async () => {
    const url = 'https://www.facebook.com/share/p/RATELIMIT/';
    const calls: string[] = [];
    const service = createNewsFetchService({
      resolveHost: PUBLIC_RESOLVER,
      transport: makeStubTransport(
        new Map<string, StubRoute | Error>([
          [url, { body: ogHtml({ title: 'حد الطلبات', description: USABLE_BODY }) }],
        ]),
        calls
      ),
      limits: { ratePerAdmin: 2, dedupTtlMs: 0 },
    });
    const actor = { id: 'admin-rate-1' };
    await service.fetchPreview(url, actor);
    await service.fetchPreview(url, actor);
    await assert.rejects(service.fetchPreview(url, actor), (error: unknown) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.statusCode, 429);
      assert.ok(/[؀-ۿ]/.test(error.message), 'rate-limit message must be Arabic');
      return true;
    });
    // A different admin is not affected by the first admin's window.
    await service.fetchPreview(url, { id: 'admin-rate-2' });
  });

  it('abuse_global_rate_limit_returns_429', async () => {
    const url = 'https://www.facebook.com/share/p/GLOBALRL/';
    const service = createNewsFetchService({
      resolveHost: PUBLIC_RESOLVER,
      transport: makeStubTransport(
        new Map<string, StubRoute | Error>([
          [url, { body: ogHtml({ title: 'حد عام', description: USABLE_BODY }) }],
        ]),
        []
      ),
      limits: { ratePerAdmin: 100, rateGlobal: 2, dedupTtlMs: 0 },
    });
    await service.fetchPreview(url, { id: 'admin-g1' });
    await service.fetchPreview(url, { id: 'admin-g2' });
    await assert.rejects(service.fetchPreview(url, { id: 'admin-g3' }), (error: unknown) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.statusCode, 429);
      return true;
    });
  });

  it('abuse_concurrency_semaphore_bounds_simultaneous_fetches', async () => {
    let active = 0;
    let maxActive = 0;
    const transport: NewsFetchTransport = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 60));
      active -= 1;
      return {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: Buffer.from(ogHtml({ title: 'تزامن', description: USABLE_BODY }), 'utf8'),
      };
    };
    const service = createNewsFetchService({
      resolveHost: PUBLIC_RESOLVER,
      transport,
      limits: { maxConcurrent: 3, ratePerAdmin: 100, rateGlobal: 100, deadlineMs: 10_000 },
    });
    const urls = [1, 2, 3, 4, 5, 6].map(
      (index) => `https://www.facebook.com/share/p/CONCURR${index}/`
    );
    const previews = await Promise.all(
      urls.map((url) => service.fetchPreview(url, { id: 'admin-concurrent' }))
    );
    assert.equal(previews.length, 6);
    assert.ok(maxActive <= 3, `concurrent transport calls must be ≤ 3, saw ${maxActive}`);
    assert.ok(maxActive > 1, 'fetches must actually overlap for this test to mean anything');
  });

  it('abuse_dedup_cache_serves_repeated_preview_without_a_second_fetch', async () => {
    const url = 'https://www.facebook.com/share/p/DEDUP1111/';
    const calls: string[] = [];
    const service = createNewsFetchService({
      resolveHost: PUBLIC_RESOLVER,
      transport: makeStubTransport(
        new Map<string, StubRoute | Error>([
          [
            url,
            {
              body: ogHtml({
                title: 'منع التكرار',
                description: USABLE_BODY,
                image: FETCH_PHOTO_URL,
                publishedTime: '2026-11-19T09:00:00.000Z',
              }),
            },
          ],
          [FETCH_PHOTO_URL, jpegPhotoRoute()],
        ]),
        calls
      ),
    });
    const first = await service.fetchPreview(url, { id: 'admin-dedup' });
    const second = await service.fetchPreview(url, { id: 'admin-dedup' });
    assert.deepEqual(second, first);
    assert.deepEqual(calls, [url, FETCH_PHOTO_URL]);
  });

  it('fetch_forbidden_for_dean_and_student_with_zero_outbound_calls', async () => {
    const url = 'https://www.facebook.com/share/p/ADMINONLY/';
    const { calls } = installFetchService({
      routes: new Map([
        [url, { body: ogHtml({ title: 'للمسؤول فقط', description: USABLE_BODY }) }],
      ]),
    });
    for (const account of [dean, student]) {
      const res = await postPreview(url, account.token);
      assert.equal(res.status, 403);
    }
    assert.deepEqual(calls, []);
  });

  // ---- T071: dynamic marker transfer on date edit ----

  it('patching_an_older_items_date_to_newest_moves_isNewest_and_enters_latest_3', async () => {
    const newestId = await insertDirect({ title: 'الأحدث قبل التعديل', date: '2026-11-19' });
    const middleId = await insertDirect({ title: 'الأوسط', date: '2026-11-15' });
    const olderId = await insertDirect({ title: 'الأقدم المعدل', date: '2026-11-10' });
    await insertDirect({ title: 'خارج الثلاثة', date: '2026-11-05' });

    const before = await apiJson<NewsListBody>(apiServer.baseUrl, '/api/news', student.token);
    assert.equal(before.body.news.find((item) => item.isNewest)?._id, newestId);

    const patched = await apiJson<{ news: NewsAdminBody }>(
      apiServer.baseUrl,
      `/api/news/${olderId}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ date: '2026-11-25' }) }
    );
    assert.equal(patched.status, 200);
    assert.equal(patched.body.news.date, '2026-11-25T12:00:00.000Z');

    const after = await apiJson<NewsListBody>(apiServer.baseUrl, '/api/news', student.token);
    const flagged = after.body.news.filter((item) => item.isNewest);
    assert.equal(flagged.length, 1, 'exactly one item carries isNewest');
    assert.equal(flagged[0]?._id, olderId);
    assert.equal(after.body.news[0]?._id, olderId);

    // The edited item enters the latest-3 (home block query shape).
    const latest3 = await apiJson<NewsListBody>(
      apiServer.baseUrl,
      '/api/news?limit=3',
      student.token
    );
    assert.deepEqual(
      latest3.body.news.map((item) => item._id),
      [olderId, newestId, middleId]
    );
  });

  // ---- T072: delete-newest backfill ----

  it('deleting_the_newest_transfers_isNewest_and_latest_3_backfills', async () => {
    const newestId = await insertDirect({ title: 'الأحدث المحذوف', date: '2026-11-20' });
    const secondId = await insertDirect({ title: 'التالي', date: '2026-11-19' });
    const thirdId = await insertDirect({ title: 'الثالث', date: '2026-11-18' });
    const fourthId = await insertDirect({ title: 'الرابع المنتظر', date: '2026-11-17' });

    const beforeLatest3 = await apiJson<NewsListBody>(
      apiServer.baseUrl,
      '/api/news?limit=3',
      student.token
    );
    assert.deepEqual(
      beforeLatest3.body.news.map((item) => item._id),
      [newestId, secondId, thirdId]
    );

    const deleted = await apiJson<{ message: string }>(
      apiServer.baseUrl,
      `/api/news/${newestId}`,
      admin.token,
      { method: 'DELETE' }
    );
    assert.equal(deleted.status, 200);

    const after = await apiJson<NewsListBody>(apiServer.baseUrl, '/api/news', student.token);
    assert.equal(after.body.total, 3);
    const flagged = after.body.news.filter((item) => item.isNewest);
    assert.equal(flagged.length, 1);
    assert.equal(flagged[0]?._id, secondId);

    // Latest-3 backfills with the next item in order (the former fourth).
    const latest3 = await apiJson<NewsListBody>(
      apiServer.baseUrl,
      '/api/news?limit=3',
      student.token
    );
    assert.deepEqual(
      latest3.body.news.map((item) => item._id),
      [secondId, thirdId, fourthId]
    );
    assert.equal(latest3.body.news[0]?.isNewest, true);
  });

  // ── T067: news seed + demo-seed production guard ──────────────────────────

  it('seed_news_inserts_exactly_the_five_posts_with_exact_urls_dates_photos_and_excerpt_flag', async () => {
    const result = await seedNews();
    assert.deepEqual(result, { inserted: 5, skipped: 0 });

    const items = await NewsItem.find({}).sort({ date: -1 }).lean();
    assert.equal(items.length, 5);
    const byUrl = new Map(items.map((item) => [item.sourceUrl, item]));
    for (const entry of NEWS_SEED_ENTRIES) {
      const item = byUrl.get(entry.sourceUrl);
      assert.ok(item, `seeded item missing for ${entry.sourceUrl}`);
      assert.equal(item.title, entry.title);
      assert.equal(item.date.toISOString(), `${entry.date}T12:00:00.000Z`);
      assert.equal(item.isExcerpt, true);
      assert.equal(item.sourceKey, computeSourceKey(entry.sourceUrl));
      assert.ok(item.photo.startsWith('data:image/jpeg;base64,'));
      assert.ok(item.photo.length <= NEWS_PHOTO_MAX_LENGTH);
      assert.equal(item.createdBy.toString(), admin.user.toString());
    }

    // The public listing shows them newest first (AI forum, 2026-11-19).
    const list = await apiJson<NewsListBody>(apiServer.baseUrl, '/api/news', student.token);
    assert.equal(list.body.total, 5);
    assert.equal(list.body.news[0]?.sourceUrl, NEWS_SEED_ENTRIES[4]?.sourceUrl);
    assert.equal(list.body.news[0]?.isNewest, true);
  });

  it('seed_news_rerun_after_an_admin_edit_changes_zero_fields', async () => {
    await seedNews();
    const caravan = await NewsItem.findOne({ sourceUrl: NEWS_SEED_ENTRIES[0]?.sourceUrl });
    assert.ok(caravan);
    caravan.title = 'عنوان معدّل من المسؤول';
    await caravan.save();

    const snapshot = async () =>
      (await NewsItem.find({}).sort({ sourceUrl: 1 }).lean<NewsItemLean[]>()).map((item) => ({
        ...item,
        _id: item._id.toString(),
        date: item.date.toISOString(),
        createdBy: item.createdBy.toString(),
        updatedBy: item.updatedBy.toString(),
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      }));
    const before = await snapshot();

    const rerun = await seedNews();
    assert.deepEqual(rerun, { inserted: 0, skipped: 5 });
    assert.deepEqual(await snapshot(), before);
  });

  it('seed_news_fails_closed_when_a_canonical_key_matches_multiple_items', async () => {
    const dupUrl = NEWS_SEED_ENTRIES[0]?.sourceUrl ?? '';
    await insertDirect({ title: 'نسخة أولى', date: '2026-11-15', sourceUrl: dupUrl });
    await insertDirect({ title: 'نسخة ثانية', date: '2026-11-15', sourceUrl: dupUrl });

    await assert.rejects(seedNews(), /matches 2 existing items/);
    assert.equal(await NewsItem.countDocuments({}), 2);
  });

  it('demo_seed_refuses_production_without_the_override_and_proceeds_with_it', async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalOverride = process.env.ALLOW_PRODUCTION_DEMO_SEED;
    const guardAdminEmail = 'guard-admin@mnu.edu.eg';
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.ALLOW_PRODUCTION_DEMO_SEED;
      assert.throws(() => assertDemoSeedAllowed(), /ALLOW_PRODUCTION_DEMO_SEED=1/);
      await assert.rejects(
        seedDatabase({
          volunteers: [],
          activities: [],
          adminEmail: guardAdminEmail,
          adminPassword: 'Password123!',
        }),
        /ALLOW_PRODUCTION_DEMO_SEED=1/
      );
      assert.equal(await User.findOne({ email: guardAdminEmail }), null);

      process.env.ALLOW_PRODUCTION_DEMO_SEED = '1';
      assert.doesNotThrow(() => assertDemoSeedAllowed());
      const seeded = await seedDatabase({
        volunteers: [],
        activities: [],
        adminEmail: guardAdminEmail,
        adminPassword: 'Password123!',
      });
      assert.ok(seeded.adminCount >= 1);
      assert.ok(await User.findOne({ email: guardAdminEmail }));
      // The demo seed never seeds news (T066).
      assert.equal(await NewsItem.countDocuments({}), 0);
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      if (originalOverride === undefined) delete process.env.ALLOW_PRODUCTION_DEMO_SEED;
      else process.env.ALLOW_PRODUCTION_DEMO_SEED = originalOverride;
      await User.deleteMany({
        email: { $in: [guardAdminEmail, 'medicine.dean@mnu.edu.eg', 'dentistry.dean@mnu.edu.eg', 'pharmacy.dean@mnu.edu.eg', 'engineering.dean@mnu.edu.eg', 'health-tech.dean@mnu.edu.eg', 'economics.dean@mnu.edu.eg', 'nursing.dean@mnu.edu.eg'] },
      });
    }
    // Outside production the guard never blocks.
    assert.doesNotThrow(() => assertDemoSeedAllowed());
  });
});
