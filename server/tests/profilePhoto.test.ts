import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
import { Application } from '../src/models/Application.js';
import { Notification } from '../src/models/Notification.js';
import { Opportunity } from '../src/models/Opportunity.js';
import { ProfilePhotoAuditRecord } from '../src/models/ProfilePhotoAuditRecord.js';
import { User } from '../src/models/User.js';
import { Volunteer } from '../src/models/Volunteer.js';
import type { TestServer } from './helpers.js';
import { apiJson, buildTestDbUri, startTestServer } from './helpers.js';

const TEST_DB_NAME = 'volunteer_hours_test_profile_photo';
const FACULTY_A = FACULTIES[0];

interface AccountResult {
  id: string;
  token: string;
  user: mongoose.Types.ObjectId;
}

interface PublicUserBody {
  id: string;
  photoUrl: string | null;
  hasPhoto: boolean;
  photoVersion: number;
  photoRemovedNoticeAt: string | null;
}

interface ErrorBody {
  message: string;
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

async function canvasDataUrl(
  color: { r: number; g: number; b: number } = { r: 200, g: 30, b: 30 },
  format: 'jpeg' | 'png' | 'gif' = 'jpeg',
  width = 512,
  height = 512
): Promise<string> {
  const pipeline = sharp({
    create: { width, height, channels: 3, background: color },
  });
  const buffer =
    format === 'jpeg'
      ? await pipeline.jpeg().toBuffer()
      : format === 'png'
        ? await pipeline.png().toBuffer()
        : await pipeline.gif().toBuffer();
  return toDataUrl(buffer, `image/${format}`);
}

/** 512×512, left half red / right half blue, carrying EXIF orientation 6. */
async function exifCanvasDataUrl(): Promise<string> {
  const blueHalf = await sharp({
    create: { width: 256, height: 512, channels: 3, background: { r: 0, g: 0, b: 255 } },
  })
    .png()
    .toBuffer();
  const buffer = await sharp({
    create: { width: 512, height: 512, channels: 3, background: { r: 255, g: 0, b: 0 } },
  })
    .composite([{ input: blueHalf, left: 256, top: 0 }])
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const metadata = await sharp(buffer).metadata();
  assert.equal(metadata.orientation, 6, 'fixture must carry EXIF orientation');
  return toDataUrl(buffer, 'image/jpeg');
}

async function transparentPngDataUrl(): Promise<string> {
  const buffer = await sharp({
    create: {
      width: 512,
      height: 512,
      channels: 4,
      background: { r: 200, g: 0, b: 0, alpha: 0.5 },
    },
  })
    .png()
    .toBuffer();
  return toDataUrl(buffer, 'image/png');
}

/** Hand-muxed animated WebP with `frames` ANMF chunks (sharp cannot author one directly). */
async function animatedWebpDataUrl(frames: number): Promise<string> {
  const width = 512;
  const height = 512;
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

interface RawResponse {
  status: number;
  headers: Headers;
  text: string;
  buffer: Buffer;
}

async function apiRaw(
  baseUrl: string,
  route: string,
  token: string | null,
  options: RequestInit = {}
): Promise<RawResponse> {
  const headers = new Headers(options.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(`${baseUrl}${route}`, { ...options, headers });
  const buffer = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, text: buffer.toString('utf8'), buffer };
}

async function storedPhotoState(userId: string): Promise<{
  photo: string;
  hasPhoto: boolean;
  photoVersion: number;
  photoRemovedNoticeAt: Date | null;
}> {
  const doc = await User.findById(userId)
    .select('+photo')
    .lean<{
      photo: string;
      hasPhoto: boolean;
      photoVersion: number;
      photoRemovedNoticeAt: Date | null;
    }>();
  assert.ok(doc, 'user must exist');
  return doc;
}

async function storedPixel(userId: string, x: number, y: number): Promise<number[]> {
  const { photo } = await storedPhotoState(userId);
  const buffer = Buffer.from(photo.split(',')[1] ?? '', 'base64');
  const { data } = await sharp(buffer)
    .extract({ left: x, top: y, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return [...data];
}

async function waitForAudit(
  filter: Record<string, unknown>,
  timeoutMs = 3000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await ProfilePhotoAuditRecord.exists(filter);
    if (found) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

describe('Profile Photo — Phase P-0 server foundation', () => {
  let env: AppEnv;
  let apiServer: TestServer;
  let admin: AccountResult;
  let dean: AccountResult;
  let student: AccountResult;
  let student2: AccountResult;
  let pendingStudent: AccountResult;

  async function putPhoto(account: AccountResult, photo: string) {
    return apiJson<{ user: PublicUserBody }>(apiServer.baseUrl, '/api/auth/me/photo', account.token, {
      method: 'PUT',
      body: JSON.stringify({ photo }),
    });
  }

  before(async () => {
    env = loadEnv();
    await connectDatabase(buildTestDbUri(env.mongoUri, TEST_DB_NAME));
    assert.equal(mongoose.connection.name, TEST_DB_NAME);
    await mongoose.connection.dropDatabase();
    await Promise.all([
      User.init(),
      ProfilePhotoAuditRecord.init(),
      Notification.init(),
      Volunteer.init(),
      Opportunity.init(),
      Application.init(),
    ]);
    const app = createApp({
      clientUrl: env.clientUrl,
      jwtSecret: env.jwtSecret,
      allowedEmailDomains: [],
      rateLimit: { photoUpload: { limit: 10_000 }, photoRead: { limit: 100_000 } },
    });
    apiServer = await startTestServer(app);
  });

  after(async () => {
    if (apiServer) {
      await apiServer.close();
    }
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Notification.deleteMany({}),
      ProfilePhotoAuditRecord.deleteMany({}),
      Volunteer.deleteMany({}),
      Opportunity.deleteMany({}),
      Application.deleteMany({}),
    ]);
    admin = await createAccount({
      email: 'photo-admin@mnu.edu.eg',
      role: 'admin',
      status: 'active',
      faculty: null,
    });
    dean = await createAccount({
      email: 'photo-dean@mnu.edu.eg',
      role: 'dean',
      status: 'active',
      faculty: FACULTY_A,
    });
    student = await createAccount({
      email: 'photo-student@mnu.edu.eg',
      role: 'student',
      status: 'active',
      faculty: FACULTY_A,
    });
    student2 = await createAccount({
      email: 'photo-student2@mnu.edu.eg',
      role: 'student',
      status: 'active',
      faculty: FACULTY_A,
    });
    pendingStudent = await createAccount({
      email: 'photo-pending@mnu.edu.eg',
      role: 'student',
      status: 'pending',
      faculty: FACULTY_A,
    });
  });

  // ---- T019: RBAC & ownership ----

  it('put_own_photo_affects_only_the_caller', async () => {
    const res = await putPhoto(student, await canvasDataUrl());
    assert.equal(res.status, 200);
    assert.equal(res.body.user.photoUrl, `/api/users/${student.id}/photo?v=1`);
    assert.equal(res.body.user.hasPhoto, true);
    assert.equal(res.body.user.photoVersion, 1);

    const other = await storedPhotoState(student2.id);
    assert.equal(other.photo, '');
    assert.equal(other.hasPhoto, false);
    assert.equal(other.photoVersion, 0);
  });

  it('moderation_delete_forbidden_for_dean_and_student_with_audit', async () => {
    await putPhoto(student, await canvasDataUrl());

    for (const actor of [dean, student2]) {
      const res = await apiJson<ErrorBody>(
        apiServer.baseUrl,
        `/api/users/${student.id}/photo`,
        actor.token,
        { method: 'DELETE', body: JSON.stringify({ expectedPhotoVersion: 1 }) }
      );
      assert.equal(res.status, 403);
      const audit = await ProfilePhotoAuditRecord.findOne({
        action: 'moderate_remove_photo',
        result: 'forbidden',
        'actor.userId': actor.user,
      }).lean();
      assert.ok(audit, 'forbidden moderation attempt must be audit-recorded');
    }

    const state = await storedPhotoState(student.id);
    assert.equal(state.hasPhoto, true);
    assert.equal(state.photoVersion, 1);
  });

  it('unauthenticated_put_is_401', async () => {
    const res = await apiRaw(apiServer.baseUrl, '/api/auth/me/photo', null, {
      method: 'PUT',
      body: JSON.stringify({ photo: await canvasDataUrl() }),
    });
    assert.equal(res.status, 401);
  });

  it('pending_account_is_403_on_every_photo_endpoint', async () => {
    await putPhoto(student, await canvasDataUrl());
    const photo = await canvasDataUrl();

    const put = await putPhoto(pendingStudent, photo);
    assert.equal(put.status, 403);

    const removeOwn = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      '/api/auth/me/photo',
      pendingStudent.token,
      { method: 'DELETE' }
    );
    assert.equal(removeOwn.status, 403);

    const dismiss = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      '/api/auth/me/photo-removal-notice/dismiss',
      pendingStudent.token,
      { method: 'POST' }
    );
    assert.equal(dismiss.status, 403);

    const read = await apiRaw(
      apiServer.baseUrl,
      `/api/users/${student.id}/photo`,
      pendingStudent.token
    );
    assert.equal(read.status, 403);
  });

  // ---- T020: pipeline & validation ----

  it('valid_upload_is_stored_as_256_jpeg_within_cap', async () => {
    const res = await putPhoto(student, await canvasDataUrl());
    assert.equal(res.status, 200);

    const { photo } = await storedPhotoState(student.id);
    assert.ok(photo.startsWith('data:image/jpeg;base64,'));
    assert.ok(photo.length <= 200_000);
    const buffer = Buffer.from(photo.split(',')[1] ?? '', 'base64');
    const metadata = await sharp(buffer).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.equal(metadata.width, 256);
    assert.equal(metadata.height, 256);
  });

  it('rejections_leave_prior_state_byte_identical', async () => {
    await putPhoto(student, await canvasDataUrl());
    const before = await storedPhotoState(student.id);

    const cases: { photo: string; message: string }[] = [
      {
        photo: await canvasDataUrl({ r: 1, g: 2, b: 3 }, 'jpeg', 256, 256),
        message: 'أبعاد الصورة غير صحيحة — أعد قصّ الصورة وحاول مجدداً',
      },
      {
        photo: `data:image/jpeg;base64,${'A'.repeat(300_001)}`,
        message: 'صيغة الصورة غير مدعومة',
      },
      {
        // PNG bytes declared as jpeg → format mismatch.
        photo: (await canvasDataUrl({ r: 9, g: 9, b: 9 }, 'png')).replace(
          'data:image/png',
          'data:image/jpeg'
        ),
        message: 'تعذر قراءة الصورة — تأكد من سلامة الملف',
      },
      {
        photo: toDataUrl(Buffer.from('not an image at all'), 'image/jpeg'),
        message: 'تعذر قراءة الصورة — تأكد من سلامة الملف',
      },
      {
        photo: 'data:image/bmp;base64,AAAA',
        message: 'صيغة الصورة غير مدعومة',
      },
    ];

    for (const testCase of cases) {
      const res = await putPhoto(student, testCase.photo);
      assert.equal(res.status, 400, testCase.message);
      assert.equal((res.body as unknown as ErrorBody).message, testCase.message);
      const after = await storedPhotoState(student.id);
      assert.equal(after.photo, before.photo);
      assert.equal(after.photoVersion, before.photoVersion);
      assert.equal(after.hasPhoto, before.hasPhoto);
    }
  });

  it('exif_orientation_is_applied_to_the_stored_avatar', async () => {
    const res = await putPhoto(student, await exifCanvasDataUrl());
    assert.equal(res.status, 200);
    // Orientation 6 rotates the frame 90° CW: the red left half lands on top.
    const top = await storedPixel(student.id, 128, 10);
    const bottom = await storedPixel(student.id, 128, 245);
    assert.ok(top[0]! > 200 && top[2]! < 80, `top pixel should be red-ish, got ${top}`);
    assert.ok(bottom[2]! > 200 && bottom[0]! < 80, `bottom pixel should be blue-ish, got ${bottom}`);
  });

  it('transparent_png_is_flattened_onto_white', async () => {
    const res = await putPhoto(student, await transparentPngDataUrl());
    assert.equal(res.status, 200);
    const center = await storedPixel(student.id, 128, 128);
    assert.ok(center[1]! > 100, `flattened pixel must not be black, got ${center}`);
  });

  it('animated_webp_and_gif_are_stored_as_static_first_frame_jpeg', async () => {
    const animated = await putPhoto(student, await animatedWebpDataUrl(2));
    assert.equal(animated.status, 200);
    let state = await storedPhotoState(student.id);
    let buffer = Buffer.from(state.photo.split(',')[1] ?? '', 'base64');
    let metadata = await sharp(buffer).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.equal(metadata.width, 256);
    assert.equal(metadata.height, 256);
    assert.equal(metadata.pages ?? 1, 1);

    const gif = await putPhoto(student2, await canvasDataUrl({ r: 10, g: 200, b: 10 }, 'gif'));
    assert.equal(gif.status, 200);
    state = await storedPhotoState(student2.id);
    buffer = Buffer.from(state.photo.split(',')[1] ?? '', 'base64');
    metadata = await sharp(buffer).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.equal(metadata.width, 256);
  });

  it('delete_own_photo_without_photo_is_400', async () => {
    const res = await apiJson<ErrorBody>(apiServer.baseUrl, '/api/auth/me/photo', student.token, {
      method: 'DELETE',
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'لا توجد صورة شخصية حالياً');
  });

  // ---- T021: versioning & serving ----

  it('versioning_etag_and_304_flow', async () => {
    const first = await putPhoto(student, await canvasDataUrl({ r: 200, g: 30, b: 30 }));
    assert.equal(first.body.user.photoUrl, `/api/users/${student.id}/photo?v=1`);

    const served = await apiRaw(apiServer.baseUrl, `/api/users/${student.id}/photo`, dean.token);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/jpeg');
    assert.equal(served.headers.get('cache-control'), 'private, no-store');
    assert.equal(served.headers.get('vary'), 'Authorization');
    const etag = served.headers.get('etag');
    assert.ok(etag);

    const conditional = await apiRaw(apiServer.baseUrl, `/api/users/${student.id}/photo`, dean.token, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(conditional.status, 304);

    const replaced = await putPhoto(student, await canvasDataUrl({ r: 30, g: 30, b: 220 }));
    assert.equal(replaced.body.user.photoUrl, `/api/users/${student.id}/photo?v=2`);

    const servedNew = await apiRaw(apiServer.baseUrl, `/api/users/${student.id}/photo`, dean.token, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(servedNew.status, 200);
    assert.notEqual(servedNew.headers.get('etag'), etag);

    const removed = await apiJson<{ user: PublicUserBody }>(
      apiServer.baseUrl,
      '/api/auth/me/photo',
      student.token,
      { method: 'DELETE' }
    );
    assert.equal(removed.status, 200);
    assert.equal(removed.body.user.photoUrl, null);
    assert.equal(removed.body.user.hasPhoto, false);

    const gone = await apiRaw(apiServer.baseUrl, `/api/users/${student.id}/photo`, dean.token);
    assert.equal(gone.status, 404);
    assert.equal((JSON.parse(gone.text) as ErrorBody).message, 'الصورة غير موجودة');
  });

  // ---- T022: moderation ----

  it('admin_moderation_removes_notifies_and_audits_with_hash', async () => {
    const upload = await canvasDataUrl({ r: 120, g: 40, b: 160 });
    await putPhoto(student, upload);
    const beforeRemoval = await storedPhotoState(student.id);
    const expectedHash = createHash('sha256').update(beforeRemoval.photo).digest('hex');

    const res = await apiJson<{ message: string }>(
      apiServer.baseUrl,
      `/api/users/${student.id}/photo`,
      admin.token,
      { method: 'DELETE', body: JSON.stringify({ expectedPhotoVersion: 1, reason: 'صورة غير لائقة' }) }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.message, 'تمت إزالة الصورة الشخصية');

    const state = await storedPhotoState(student.id);
    assert.equal(state.hasPhoto, false);
    assert.equal(state.photo, '');
    assert.equal(state.photoVersion, 2);
    assert.ok(state.photoRemovedNoticeAt instanceof Date);

    const notification = await Notification.findOne({
      user: student.user,
      type: 'profile_photo_removed',
    }).lean();
    assert.ok(notification);
    assert.equal(notification?.title, 'تمت إزالة صورتك الشخصية');
    assert.equal(notification?.link, '/me/profile');

    const audit = await ProfilePhotoAuditRecord.findOne({
      action: 'moderate_remove_photo',
      result: 'success',
      targetUserId: student.user,
    }).lean();
    assert.ok(audit);
    assert.equal(audit?.removedPhotoHash, expectedHash);
    assert.equal(audit?.reason, 'صورة غير لائقة');
  });

  it('admin_can_moderate_a_deans_photo', async () => {
    await putPhoto(dean, await canvasDataUrl({ r: 40, g: 160, b: 90 }));
    const res = await apiJson<{ message: string }>(
      apiServer.baseUrl,
      `/api/users/${dean.id}/photo`,
      admin.token,
      { method: 'DELETE', body: JSON.stringify({ expectedPhotoVersion: 1 }) }
    );
    assert.equal(res.status, 200);
    const state = await storedPhotoState(dean.id);
    assert.equal(state.hasPhoto, false);
    assert.ok(state.photoRemovedNoticeAt instanceof Date);
  });

  it('stale_expected_version_is_409_and_photo_survives', async () => {
    await putPhoto(student, await canvasDataUrl({ r: 200, g: 30, b: 30 }));
    await putPhoto(student, await canvasDataUrl({ r: 30, g: 200, b: 30 }));

    const res = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/users/${student.id}/photo`,
      admin.token,
      { method: 'DELETE', body: JSON.stringify({ expectedPhotoVersion: 1 }) }
    );
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'تم تغيير الصورة منذ عرضها — راجع الصورة الجديدة وحاول مجدداً');

    const state = await storedPhotoState(student.id);
    assert.equal(state.hasPhoto, true);
    assert.equal(state.photoVersion, 2);

    const audit = await ProfilePhotoAuditRecord.findOne({
      action: 'moderate_remove_photo',
      result: 'version_conflict',
      targetUserId: student.user,
    }).lean();
    assert.ok(audit);
  });

  it('missing_expected_version_is_400', async () => {
    await putPhoto(student, await canvasDataUrl());
    const res = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      `/api/users/${student.id}/photo`,
      admin.token,
      { method: 'DELETE', body: JSON.stringify({}) }
    );
    assert.equal(res.status, 400);
  });

  it('identical_reupload_after_moderation_is_rejected_and_notice_survives_upload', async () => {
    const removedUpload = await canvasDataUrl({ r: 88, g: 120, b: 200 });
    await putPhoto(student, removedUpload);
    const removed = await apiJson<{ message: string }>(
      apiServer.baseUrl,
      `/api/users/${student.id}/photo`,
      admin.token,
      { method: 'DELETE', body: JSON.stringify({ expectedPhotoVersion: 1 }) }
    );
    assert.equal(removed.status, 200);

    const reupload = await putPhoto(student, removedUpload);
    assert.equal(reupload.status, 400);
    assert.equal(
      (reupload.body as unknown as ErrorBody).message,
      'هذه الصورة أزالها المشرف سابقاً — اختر صورة مختلفة'
    );

    const different = await putPhoto(student, await canvasDataUrl({ r: 10, g: 10, b: 10 }));
    assert.equal(different.status, 200);
    assert.ok(different.body.user.photoRemovedNoticeAt, 'upload must NOT clear the notice');

    const state = await storedPhotoState(student.id);
    assert.ok(state.photoRemovedNoticeAt instanceof Date);

    const dismissed = await apiJson<{ user: PublicUserBody }>(
      apiServer.baseUrl,
      '/api/auth/me/photo-removal-notice/dismiss',
      student.token,
      { method: 'POST' }
    );
    assert.equal(dismissed.status, 200);
    assert.equal(dismissed.body.user.photoRemovedNoticeAt, null);
    const afterDismiss = await storedPhotoState(student.id);
    assert.equal(afterDismiss.photoRemovedNoticeAt, null);
  });

  // ---- T023 (main app parts): disabled target + payload hygiene ----

  it('disabled_targets_photo_is_404', async () => {
    await putPhoto(student, await canvasDataUrl());
    await User.updateOne({ _id: student.user }, { $set: { status: 'disabled' } });
    const res = await apiRaw(apiServer.baseUrl, `/api/users/${student.id}/photo`, admin.token);
    assert.equal(res.status, 404);
    assert.equal((JSON.parse(res.text) as ErrorBody).message, 'الصورة غير موجودة');
  });

  it('payload_hygiene_no_data_image_anywhere', async () => {
    // A linked volunteer + student account carrying a photo.
    const volunteer = await Volunteer.create({
      volunteerId: 'V-PHOTO-1',
      fullName: 'طالب الصورة',
      category: 'student',
      faculty: FACULTY_A,
    });
    await User.updateOne({ _id: student.user }, { $set: { volunteer: volunteer._id } });
    await putPhoto(student, await canvasDataUrl({ r: 200, g: 160, b: 20 }));

    // Login payload.
    const login = await apiRaw(apiServer.baseUrl, '/api/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ email: 'photo-student@mnu.edu.eg', password: 'Password123!' }),
    });
    assert.equal(login.status, 200);
    assert.ok(!login.text.includes('data:image'));
    assert.ok(!login.text.includes('"photo":'));

    // Session payload.
    const me = await apiRaw(apiServer.baseUrl, '/api/auth/me', student.token);
    assert.equal(me.status, 200);
    assert.ok(!me.text.includes('data:image'));
    const meUser = (JSON.parse(me.text) as { user: PublicUserBody }).user;
    assert.equal(meUser.photoUrl, `/api/users/${student.id}/photo?v=1`);

    // Admin users list.
    const users = await apiRaw(apiServer.baseUrl, '/api/users', admin.token);
    assert.equal(users.status, 200);
    assert.ok(!users.text.includes('data:image'));
    assert.ok(!users.text.includes('"photo":'));
    const listed = (
      JSON.parse(users.text) as { users: PublicUserBody[] }
    ).users.find((row) => row.id === student.id);
    assert.equal(listed?.photoUrl, `/api/users/${student.id}/photo?v=1`);
    assert.equal(listed?.hasPhoto, true);
    assert.equal(listed?.photoVersion, 1);

    // Volunteers list.
    const volunteers = await apiRaw(apiServer.baseUrl, '/api/volunteers', admin.token);
    assert.equal(volunteers.status, 200);
    assert.ok(!volunteers.text.includes('data:image'));
    const row = (
      JSON.parse(volunteers.text) as {
        volunteers: { linkedUserId: string | null; photoUrl: string | null; hasPhoto: boolean; photoVersion: number }[];
      }
    ).volunteers.find((entry) => entry.linkedUserId === student.id);
    assert.ok(row);
    assert.equal(row?.photoUrl, `/api/users/${student.id}/photo?v=1`);
    assert.equal(row?.hasPhoto, true);
    assert.equal(row?.photoVersion, 1);

    // Opportunity applicants + live attendees (fixtures created directly).
    const now = Date.now();
    const opportunity = await Opportunity.create({
      title: 'فرصة اختبار الصور',
      description: 'وصف الفرصة',
      fields: ['medical'],
      activityType: 'قافلة',
      location: { name: 'المقر الرئيسي', address: 'عنوان المقر' },
      startAt: new Date(now - 3_600_000),
      endAt: new Date(now + 7_200_000),
      registrationDeadline: new Date(now - 7_200_000),
      hours: 3,
      contactName: 'مسؤول التواصل',
      contactPhone: '01000000000',
      contactEmail: 'contact@mnu.edu.eg',
      faculty: null,
      slots: { student: 5, academic: 0, admin: 0 },
      approvalMode: 'manual',
      status: 'published',
      createdBy: admin.user,
    });
    await Application.create({
      opportunity: opportunity._id,
      volunteer: volunteer._id,
      user: student.user,
      faculty: FACULTY_A,
      category: 'student',
      status: 'accepted',
    });

    interface StampedRow {
      userPhotoUrl: string | null;
      userHasPhoto: boolean;
      userPhotoVersion: number;
    }

    const applicants = await apiRaw(
      apiServer.baseUrl,
      `/api/opportunities/${opportunity._id.toString()}/applications`,
      admin.token
    );
    assert.equal(applicants.status, 200);
    assert.ok(!applicants.text.includes('data:image'));
    const application = (JSON.parse(applicants.text) as { applications: StampedRow[] })
      .applications[0];
    assert.equal(application?.userPhotoUrl, `/api/users/${student.id}/photo?v=1`);
    assert.equal(application?.userHasPhoto, true);
    assert.equal(application?.userPhotoVersion, 1);

    const live = await apiRaw(
      apiServer.baseUrl,
      `/api/opportunities/${opportunity._id.toString()}/live`,
      admin.token
    );
    assert.equal(live.status, 200);
    assert.ok(!live.text.includes('data:image'));
    const attendee = (JSON.parse(live.text) as { attendees: StampedRow[] }).attendees[0];
    assert.equal(attendee?.userPhotoUrl, `/api/users/${student.id}/photo?v=1`);
    assert.equal(attendee?.userHasPhoto, true);
    assert.equal(attendee?.userPhotoVersion, 1);
  });
});

describe('Profile Photo — P-0 rate limits & bulk-read anomaly (default limits)', () => {
  let env: AppEnv;
  let apiServer: TestServer;
  let uploader: AccountResult;
  let reader: AccountResult;

  before(async () => {
    env = loadEnv();
    const app = createApp({
      clientUrl: env.clientUrl,
      jwtSecret: env.jwtSecret,
      allowedEmailDomains: [],
    });
    apiServer = await startTestServer(app);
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
    await Promise.all([
      User.deleteMany({}),
      Notification.deleteMany({}),
      ProfilePhotoAuditRecord.deleteMany({}),
    ]);
    uploader = await createAccount({
      email: 'limit-uploader@mnu.edu.eg',
      role: 'student',
      status: 'active',
      faculty: FACULTY_A,
    });
    reader = await createAccount({
      email: 'limit-reader@mnu.edu.eg',
      role: 'student',
      status: 'active',
      faculty: FACULTY_A,
    });
  });

  it('eleventh_upload_within_an_hour_is_429_with_rate_limited_audit', async () => {
    const photo = await canvasDataUrl({ r: 60, g: 60, b: 60 });
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const res = await apiJson<{ user: PublicUserBody }>(
        apiServer.baseUrl,
        '/api/auth/me/photo',
        uploader.token,
        { method: 'PUT', body: JSON.stringify({ photo }) }
      );
      assert.equal(res.status, 200, `upload ${attempt} must pass`);
    }
    const eleventh = await apiJson<ErrorBody>(
      apiServer.baseUrl,
      '/api/auth/me/photo',
      uploader.token,
      { method: 'PUT', body: JSON.stringify({ photo }) }
    );
    assert.equal(eleventh.status, 429);
    assert.equal(eleventh.body.message, 'محاولات كثيرة — حاول مرة أخرى لاحقاً');

    const audited = await waitForAudit({
      action: 'set_photo',
      result: 'rate_limited',
      'actor.userId': uploader.user,
    });
    assert.ok(audited, 'rate-limited upload must write a rate_limited audit record');
  });

  it('more_than_200_distinct_reads_write_exactly_one_bulk_alert', async () => {
    const stored = await sharp({
      create: { width: 256, height: 256, channels: 3, background: { r: 90, g: 90, b: 90 } },
    })
      .jpeg()
      .toBuffer();
    const storedDataUrl = toDataUrl(stored, 'image/jpeg');
    const passwordHash = await bcrypt.hash('Password123!', 10);
    const docs = Array.from({ length: 205 }, (_, index) => ({
      email: `bulk-${index}@mnu.edu.eg`,
      passwordHash,
      fullName: `قارئ جماعي ${index}`,
      role: 'student' as const,
      status: 'active' as const,
      faculty: FACULTY_A,
      photo: storedDataUrl,
      hasPhoto: true,
      photoVersion: 1,
    }));
    const created = await User.insertMany(docs);

    for (const target of created) {
      const res = await apiRaw(
        apiServer.baseUrl,
        `/api/users/${target._id.toString()}/photo`,
        reader.token
      );
      assert.equal(res.status, 200);
    }

    const alerted = await waitForAudit({
      action: 'photo_read_bulk_alert',
      'actor.userId': reader.user,
    });
    assert.ok(alerted, 'crossing 200 distinct reads must write the bulk alert');

    // Further reads of already-seen photos must not write a second alert.
    const again = created[0];
    assert.ok(again);
    await apiRaw(apiServer.baseUrl, `/api/users/${again._id.toString()}/photo`, reader.token);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const count = await ProfilePhotoAuditRecord.countDocuments({
      action: 'photo_read_bulk_alert',
      'actor.userId': reader.user,
    });
    assert.equal(count, 1);
  });

  it('reads_beyond_600_per_hour_are_429', async () => {
    await User.updateOne(
      { _id: reader.user },
      { $set: { hasPhoto: true, photoVersion: 1 } }
    );
    const stored = await sharp({
      create: { width: 256, height: 256, channels: 3, background: { r: 30, g: 30, b: 30 } },
    })
      .jpeg()
      .toBuffer();
    await User.updateOne(
      { _id: reader.user },
      { $set: { photo: toDataUrl(stored, 'image/jpeg') } }
    );

    let lastStatus = 0;
    for (let attempt = 1; attempt <= 601; attempt += 1) {
      const res = await apiRaw(
        apiServer.baseUrl,
        `/api/users/${reader.id}/photo`,
        reader.token
      );
      lastStatus = res.status;
      if (attempt <= 600) {
        assert.equal(res.status, 200, `read ${attempt} must pass`);
      }
    }
    assert.equal(lastStatus, 429);
  });
});
