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
import { FACULTIES } from '../src/constants/enums.js';
import { NewsItem } from '../src/models/NewsItem.js';
import { User } from '../src/models/User.js';
import { computeNewsPhotoHash } from '../src/services/news.service.js';
import {
  configurePhotoTokenSecret,
  signPhotoToken,
  verifyPhotoToken,
} from '../src/utils/photoToken.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, startTestServer } from './helpers.js';

/**
 * Signed photo capability URLs (photo-loading fix): unit coverage for the
 * token signer/verifier plus HTTP coverage that the four photo-bytes routes
 * accept a valid token without a Bearer session, bind it to the photo's
 * current version, and keep the session behaviour untouched.
 */

const TEST_DB_NAME = 'volunteer_hours_test_photo_token';
const TEST_PHOTO_SECRET = 'photo-token-test-secret';
const FACULTY_A = FACULTIES[0];

interface AccountResult {
  id: string;
  token: string;
  user: mongoose.Types.ObjectId;
}

interface PublicUserBody {
  id: string;
  photoUrl: string | null;
  avatarSrc: string | null;
  avatarThumbSrc: string | null;
  hasPhoto: boolean;
  photoVersion: number;
}

interface NewsBody {
  _id: string;
  photoUrl: string;
  photoSrc: string;
  photoThumbSrc?: string;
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

async function canvasDataUrl(color: { r: number; g: number; b: number }): Promise<string> {
  const buffer = await sharp({
    create: { width: 512, height: 512, channels: 3, background: color },
  })
    .jpeg()
    .toBuffer();
  return `data:image/jpeg;base64,${buffer.toString('base64')}`;
}

async function tinyJpegDataUrl(): Promise<string> {
  const buffer = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 40, g: 90, b: 160 } },
  })
    .jpeg()
    .toBuffer();
  return `data:image/jpeg;base64,${buffer.toString('base64')}`;
}

/** Raw fetch with NO Authorization header — the way an <img> tag loads. */
async function fetchAsImg(url: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, { headers });
}

function tamperSignature(token: string): string {
  const [payload, signature] = token.split('.');
  const flipped = (signature?.startsWith('A') ? 'B' : 'A') + (signature ?? '').slice(1);
  return `${payload}.${flipped}`;
}

describe('photo token signer/verifier (unit)', () => {
  before(() => {
    configurePhotoTokenSecret(TEST_PHOTO_SECRET);
  });

  it('roundtrips_a_valid_token', () => {
    const token = signPhotoToken({ kind: 'user', id: 'abc123', version: '3' });
    const payload = verifyPhotoToken(token);
    assert.equal(payload?.kind, 'user');
    assert.equal(payload?.id, 'abc123');
    assert.equal(payload?.version, '3');
    assert.ok((payload?.exp ?? 0) > Math.floor(Date.now() / 1000));
  });

  it('rejects_a_tampered_signature', () => {
    const token = signPhotoToken({ kind: 'news', id: 'n1', version: 'hash' });
    assert.equal(verifyPhotoToken(tamperSignature(token)), null);
  });

  it('rejects_a_tampered_payload', () => {
    const token = signPhotoToken({ kind: 'news', id: 'n1', version: 'hash' });
    const [, signature] = token.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ kind: 'news', id: 'n2', version: 'hash', exp: 9999999999 }),
      'utf8'
    ).toString('base64url');
    assert.equal(verifyPhotoToken(`${forgedPayload}.${signature}`), null);
  });

  it('rejects_an_expired_token', () => {
    const token = signPhotoToken({ kind: 'user', id: 'abc123', version: '3' }, -60);
    assert.equal(verifyPhotoToken(token), null);
  });

  it('rejects_a_token_signed_with_a_different_secret', () => {
    const token = signPhotoToken({ kind: 'user', id: 'abc123', version: '3' });
    configurePhotoTokenSecret('a-different-secret');
    try {
      assert.equal(verifyPhotoToken(token), null);
    } finally {
      configurePhotoTokenSecret(TEST_PHOTO_SECRET);
    }
  });

  it('mints_byte_identical_tokens_within_the_hour_so_browser_caches_can_hit', () => {
    // The URL is the HTTP cache key: if two DTO responses minted different
    // token strings for the same photo+version, the cache could never hit.
    const first = signPhotoToken({ kind: 'user', id: 'abc123', version: '3' });
    const second = signPhotoToken({ kind: 'user', id: 'abc123', version: '3' });
    assert.equal(first, second);
    const payload = verifyPhotoToken(first);
    assert.equal((payload?.exp ?? 0) % 3600, 0);
  });

  it('rejects_garbage_input', () => {
    assert.equal(verifyPhotoToken(''), null);
    assert.equal(verifyPhotoToken('not-a-token'), null);
    assert.equal(verifyPhotoToken('.'), null);
  });
});

describe('signed photo URLs over HTTP', () => {
  let env: AppEnv;
  let apiServer: TestServer;
  let admin: AccountResult;
  let student: AccountResult;
  let otherStudent: AccountResult;
  let tinyPhoto: string;

  async function uploadPhoto(account: AccountResult, color: { r: number; g: number; b: number }) {
    return apiJson<{ user: PublicUserBody }>(apiServer.baseUrl, '/api/auth/me/photo', account.token, {
      method: 'PUT',
      body: JSON.stringify({ photo: await canvasDataUrl(color) }),
    });
  }

  async function createNews(photo: string): Promise<NewsBody> {
    const created = await apiJson<{ news: NewsBody }>(apiServer.baseUrl, '/api/news', admin.token, {
      method: 'POST',
      body: JSON.stringify({
        title: 'خبر بصورة موقعة',
        summary: 'ملخص الخبر',
        body: 'نص الخبر الكامل',
        photo,
        date: '2026-11-19',
        sourceUrl: '',
        isExcerpt: false,
      }),
    });
    assert.equal(created.status, 201);
    return created.body.news;
  }

  before(async () => {
    env = loadEnv();
    await connectDatabase(buildTestDbUri(env.mongoUri, TEST_DB_NAME));
    assert.equal(mongoose.connection.name, TEST_DB_NAME);
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), NewsItem.init()]);
    const app = createApp({
      clientUrl: env.clientUrl,
      jwtSecret: env.jwtSecret,
      photoTokenSecret: TEST_PHOTO_SECRET,
    });
    apiServer = await startTestServer(app);
    configurePhotoTokenSecret(TEST_PHOTO_SECRET);
    tinyPhoto = await tinyJpegDataUrl();

    admin = await createAccount({
      email: 'token-admin@mnu.edu.eg',
      role: 'admin',
      status: 'active',
      faculty: null,
    });
    student = await createAccount({
      email: 'token-student@mnu.edu.eg',
      role: 'student',
      status: 'active',
      faculty: FACULTY_A,
    });
    otherStudent = await createAccount({
      email: 'token-other@mnu.edu.eg',
      role: 'student',
      status: 'active',
      faculty: FACULTY_A,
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
    await User.updateMany({}, { $set: { photo: '', hasPhoto: false, photoVersion: 0 } });
    await NewsItem.deleteMany({});
  });

  it('dtos_carry_signed_render_urls_for_users_and_news', async () => {
    const uploaded = await uploadPhoto(student, { r: 200, g: 30, b: 30 });
    assert.equal(uploaded.status, 200);
    assert.match(uploaded.body.user.avatarSrc ?? '', new RegExp(`^/api/users/${student.id}/photo\\?t=`));
    assert.match(
      uploaded.body.user.avatarThumbSrc ?? '',
      new RegExp(`^/api/users/${student.id}/photo/thumb\\?t=`)
    );

    const news = await createNews(tinyPhoto);
    assert.match(news.photoSrc, new RegExp(`^/api/news/${news._id}/photo\\?t=`));

    const list = await apiJson<{ news: NewsBody[] }>(apiServer.baseUrl, '/api/news', student.token);
    const listed = list.body.news.find((item) => item._id === news._id);
    assert.match(listed?.photoSrc ?? '', new RegExp(`^/api/news/${news._id}/photo\\?t=`));
    assert.match(
      listed?.photoThumbSrc ?? '',
      new RegExp(`^/api/news/${news._id}/photo/thumb\\?t=`)
    );
  });

  it('serves_user_photo_bytes_to_a_bare_img_request_with_a_valid_token', async () => {
    const uploaded = await uploadPhoto(student, { r: 200, g: 30, b: 30 });
    const src = uploaded.body.user.avatarSrc as string;

    const response = await fetchAsImg(`${apiServer.baseUrl}${src}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.equal(response.headers.get('cache-control'), 'private, max-age=3600');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length > 0);

    // The same bytes the session path serves.
    const sessionResponse = await fetch(`${apiServer.baseUrl}/api/users/${student.id}/photo`, {
      headers: { Authorization: `Bearer ${otherStudent.token}` },
    });
    assert.equal(sessionResponse.status, 200);
    assert.deepEqual(Buffer.from(await sessionResponse.arrayBuffer()), bytes);
  });

  it('serves_the_128px_user_thumb_to_a_token_request', async () => {
    const uploaded = await uploadPhoto(student, { r: 30, g: 160, b: 60 });
    const thumbSrc = uploaded.body.user.avatarThumbSrc as string;

    const response = await fetchAsImg(`${apiServer.baseUrl}${thumbSrc}`);
    assert.equal(response.status, 200);
    const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    assert.equal(metadata.width, 128);
  });

  it('answers_304_to_a_token_request_with_a_matching_if_none_match', async () => {
    const uploaded = await uploadPhoto(student, { r: 90, g: 90, b: 200 });
    const src = uploaded.body.user.avatarSrc as string;

    const first = await fetchAsImg(`${apiServer.baseUrl}${src}`);
    assert.equal(first.status, 200);
    const etag = first.headers.get('etag');
    assert.ok(etag);
    await first.arrayBuffer();

    const revalidated = await fetchAsImg(`${apiServer.baseUrl}${src}`, {
      'If-None-Match': etag,
    });
    assert.equal(revalidated.status, 304);
    assert.equal((await revalidated.text()).length, 0);
  });

  it('rejects_a_tampered_token_and_a_missing_token', async () => {
    const uploaded = await uploadPhoto(student, { r: 200, g: 30, b: 30 });
    const src = uploaded.body.user.avatarSrc as string;
    const token = new URL(`${apiServer.baseUrl}${src}`).searchParams.get('t') as string;

    const tampered = await fetchAsImg(
      `${apiServer.baseUrl}/api/users/${student.id}/photo?t=${tamperSignature(token)}`
    );
    assert.equal(tampered.status, 401);

    const missing = await fetchAsImg(`${apiServer.baseUrl}/api/users/${student.id}/photo`);
    assert.equal(missing.status, 401);
  });

  it('rejects_a_token_minted_for_another_photo_or_kind', async () => {
    await uploadPhoto(student, { r: 200, g: 30, b: 30 });
    const otherUpload = await uploadPhoto(otherStudent, { r: 30, g: 30, b: 220 });
    const otherToken = new URL(
      `${apiServer.baseUrl}${otherUpload.body.user.avatarSrc}`
    ).searchParams.get('t') as string;

    // Photo A's token presented on photo B's path → reject.
    const crossPhoto = await fetchAsImg(
      `${apiServer.baseUrl}/api/users/${student.id}/photo?t=${otherToken}`
    );
    assert.equal(crossPhoto.status, 401);

    // A user-kind token presented on a news path → reject.
    const news = await createNews(tinyPhoto);
    const crossKind = await fetchAsImg(
      `${apiServer.baseUrl}/api/news/${news._id}/photo?t=${otherToken}`
    );
    assert.equal(crossKind.status, 401);
  });

  it('rejects_an_expired_token_over_http', async () => {
    await uploadPhoto(student, { r: 200, g: 30, b: 30 });
    const expired = signPhotoToken(
      { kind: 'user', id: student.id, version: '1' },
      -60
    );
    const response = await fetchAsImg(
      `${apiServer.baseUrl}/api/users/${student.id}/photo?t=${expired}`
    );
    assert.equal(response.status, 401);
  });

  it('a_replaced_photo_kills_the_old_signed_url_and_a_removed_photo_404s', async () => {
    const first = await uploadPhoto(student, { r: 200, g: 30, b: 30 });
    const firstSrc = first.body.user.avatarSrc as string;
    assert.equal((await fetchAsImg(`${apiServer.baseUrl}${firstSrc}`)).status, 200);

    const second = await uploadPhoto(student, { r: 30, g: 200, b: 90 });
    const secondSrc = second.body.user.avatarSrc as string;
    assert.notEqual(secondSrc, firstSrc);
    // Version moved 1 → 2: the old URL's binding is dead.
    assert.equal((await fetchAsImg(`${apiServer.baseUrl}${firstSrc}`)).status, 404);
    assert.equal((await fetchAsImg(`${apiServer.baseUrl}${secondSrc}`)).status, 200);

    const removed = await apiJson<{ user: PublicUserBody }>(
      apiServer.baseUrl,
      '/api/auth/me/photo',
      student.token,
      { method: 'DELETE' }
    );
    assert.equal(removed.status, 200);
    assert.equal(removed.body.user.avatarSrc, null);
    assert.equal((await fetchAsImg(`${apiServer.baseUrl}${secondSrc}`)).status, 404);
  });

  it('serves_news_photo_and_thumb_to_token_requests_and_binds_the_version', async () => {
    const news = await createNews(tinyPhoto);

    const full = await fetchAsImg(`${apiServer.baseUrl}${news.photoSrc}`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('cache-control'), 'private, max-age=3600');
    const etag = full.headers.get('etag');
    assert.ok(etag);
    await full.arrayBuffer();

    const revalidated = await fetchAsImg(`${apiServer.baseUrl}${news.photoSrc}`, {
      'If-None-Match': etag,
    });
    assert.equal(revalidated.status, 304);

    const list = await apiJson<{ news: NewsBody[] }>(apiServer.baseUrl, '/api/news', student.token);
    const listed = list.body.news.find((item) => item._id === news._id);
    const thumb = await fetchAsImg(`${apiServer.baseUrl}${listed?.photoThumbSrc}`);
    assert.equal(thumb.status, 200);
    await thumb.arrayBuffer();

    // Replace the photo: the old signed URL must die (version = photo hash).
    const replacement = await tinyJpegDataUrlWide();
    const patched = await apiJson<{ news: NewsBody }>(
      apiServer.baseUrl,
      `/api/news/${news._id}`,
      admin.token,
      { method: 'PATCH', body: JSON.stringify({ photo: replacement }) }
    );
    assert.equal(patched.status, 200);
    assert.notEqual(patched.body.news.photoSrc, news.photoSrc);
    assert.equal((await fetchAsImg(`${apiServer.baseUrl}${news.photoSrc}`)).status, 404);
    assert.equal((await fetchAsImg(`${apiServer.baseUrl}${patched.body.news.photoSrc}`)).status, 200);

    // Delete the item: its signed URL 404s.
    const deleted = await apiJson(apiServer.baseUrl, `/api/news/${news._id}`, admin.token, {
      method: 'DELETE',
    });
    assert.equal(deleted.status, 200);
    assert.equal(
      (await fetchAsImg(`${apiServer.baseUrl}${patched.body.news.photoSrc}`)).status,
      404
    );
  });

  it('legacy_news_items_without_a_stored_photo_hash_still_get_working_signed_urls', async () => {
    // Insert directly WITHOUT photoHash, like a pre-fix document.
    const created = await NewsItem.create({
      title: 'خبر قديم',
      summary: 'ملخص',
      body: 'نص',
      photo: tinyPhoto,
      date: new Date('2026-11-19T12:00:00.000Z'),
      sourceUrl: '',
      sourceKey: '',
      isExcerpt: false,
      createdBy: admin.user,
      updatedBy: admin.user,
    });
    const id = created._id.toString();
    const stored = await NewsItem.findById(id).lean();
    assert.equal(stored?.photoHash ?? '', '');

    const list = await apiJson<{ news: NewsBody[] }>(apiServer.baseUrl, '/api/news', student.token);
    const listed = list.body.news.find((item) => item._id === id);
    assert.ok(listed?.photoSrc.includes('?t='));
    const response = await fetchAsImg(`${apiServer.baseUrl}${listed?.photoSrc}`);
    assert.equal(response.status, 200);
    await response.arrayBuffer();

    // The lazily resolved version equals the hash of the stored photo.
    const detail = await apiJson<{ news: NewsBody }>(apiServer.baseUrl, `/api/news/${id}`, student.token);
    const token = new URL(`${apiServer.baseUrl}${detail.body.news.photoSrc}`).searchParams.get('t');
    const payload = verifyPhotoToken(token as string);
    assert.equal(payload?.version, computeNewsPhotoHash(tinyPhoto));
  });
});

async function tinyJpegDataUrlWide(): Promise<string> {
  const buffer = await sharp({
    create: { width: 96, height: 48, channels: 3, background: { r: 200, g: 140, b: 30 } },
  })
    .jpeg()
    .toBuffer();
  return `data:image/jpeg;base64,${buffer.toString('base64')}`;
}
