import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import sharp from 'sharp';
import {
  NEWS_IMAGE_JPEG_QUALITY,
  PHOTO_READ_BULK_ALERT_THRESHOLD,
  PHOTO_STORED_MAX_LENGTH,
  PHOTO_TARGET_DIMENSION,
} from '../constants/enums.js';
import { ProfilePhotoAuditRecord } from '../models/ProfilePhotoAuditRecord.js';
import type {
  ProfilePhotoAuditAction,
  ProfilePhotoAuditResult,
} from '../models/ProfilePhotoAuditRecord.js';
import { User } from '../models/User.js';
import type { UserLean } from '../models/User.js';
import { AppError } from '../utils/errors.js';
import { signedUserPhotoPath } from '../utils/photoToken.js';
import type { ModerationRemoveInput } from '../validators/profilePhoto.schema.js';
import type { PublicUser } from './auth.service.js';
import { serializeUser } from './auth.service.js';
import type { ImagePipelineMessages } from './image.service.js';
import { decodeAndVerifyImage, encodeJpegDataUrl } from './image.service.js';
import { notifyProfilePhotoRemoved } from './notification.service.js';

const AVATAR_MESSAGES: ImagePipelineMessages = {
  unsupportedFormat: 'صيغة الصورة غير مدعومة',
  emptyData: 'صيغة الصورة غير مدعومة',
  undecodable: 'تعذر قراءة الصورة — تأكد من سلامة الملف',
  formatMismatch: 'تعذر قراءة الصورة — تأكد من سلامة الملف',
  dimensionsTooLarge: 'الصورة كبيرة جداً — اختر صورة أصغر',
  pixelsTooLarge: 'الصورة كبيرة جداً — اختر صورة أصغر',
  framesTooLarge: 'الصورة كبيرة جداً — اختر صورة أصغر',
  storedTooLarge: 'الصورة كبيرة جداً — اختر صورة أصغر',
};

/** The client's fixed crop canvas dimension (contracts §1, M2). */
const AVATAR_CANVAS_DIMENSION = 512;

export interface UserPhotoImage {
  contentType: string;
  body: Buffer;
  etag: string;
  /** The owner's current photoVersion — the signed-URL version binding. */
  photoVersion: number;
}

/** Avatar thumbnail width (photo-loading fix): pill/list avatars render at
 * 32–56px, so a 128px derivative covers retina without the full body. */
export const AVATAR_THUMB_WIDTH = 128;
const AVATAR_THUMB_JPEG_QUALITY = 78;

/** SHA-256 hex of a stored avatar data URL (audit hash, never the bytes). */
export function hashStoredPhoto(dataUrl: string): string {
  return createHash('sha256').update(dataUrl).digest('hex');
}

/**
 * Avatar pipeline (T007, research §2): shared decode-verify core → the
 * received image MUST be exactly the client's 512×512 canvas (M2) → first
 * frame only for animated inputs → EXIF rotate() → cover-resize 256×256 →
 * flatten onto white → JPEG q82. The raw uploaded bytes are never stored.
 */
export async function processAvatarPhoto(dataUrl: string): Promise<string> {
  const { buffer, metadata } = await decodeAndVerifyImage(dataUrl, {
    declaredFormats: ['jpeg', 'png', 'webp', 'gif'],
    messages: AVATAR_MESSAGES,
  });
  if (metadata.width !== AVATAR_CANVAS_DIMENSION || metadata.height !== AVATAR_CANVAS_DIMENSION) {
    throw new AppError(400, 'أبعاد الصورة غير صحيحة — أعد قصّ الصورة وحاول مجدداً');
  }
  return encodeJpegDataUrl(buffer, {
    animated: false,
    transform: (pipeline) =>
      pipeline
        .rotate()
        .resize(PHOTO_TARGET_DIMENSION, PHOTO_TARGET_DIMENSION, {
          fit: 'cover',
          position: 'centre',
        })
        .flatten({ background: '#ffffff' }),
    quality: NEWS_IMAGE_JPEG_QUALITY,
    maxLength: PHOTO_STORED_MAX_LENGTH,
    messages: AVATAR_MESSAGES,
  });
}

/**
 * Writes one immutable profile-photo audit record (T003, research §10).
 * Successful mutations are recorded in the service; failed attempts are
 * recorded at the route layer via this same helper. No photo bytes or names.
 */
export async function writeProfilePhotoAuditRecord(input: {
  actor: PublicUser;
  action: ProfilePhotoAuditAction;
  targetUserId: string;
  result: ProfilePhotoAuditResult;
  removedPhotoHash?: string | null;
  reason?: string | null;
}): Promise<void> {
  await ProfilePhotoAuditRecord.create({
    actor: { userId: new mongoose.Types.ObjectId(input.actor.id), role: input.actor.role },
    action: input.action,
    targetUserId: new mongoose.Types.ObjectId(input.targetUserId),
    result: input.result,
    removedPhotoHash: input.removedPhotoHash ?? null,
    reason: input.reason ?? null,
  });
}

/**
 * Sets or replaces the caller's own photo (T008). Rejects a byte-identical
 * re-upload of the photo a moderator most recently removed for this user
 * (M7). Never touches photoRemovedNoticeAt (M1).
 */
export async function setPhoto(actor: PublicUser, dataUrl: string): Promise<PublicUser> {
  const processed = await processAvatarPhoto(dataUrl);

  const latestRemoval = await ProfilePhotoAuditRecord.findOne({
    targetUserId: new mongoose.Types.ObjectId(actor.id),
    action: 'moderate_remove_photo',
    result: 'success',
    removedPhotoHash: { $ne: null },
  })
    .sort({ createdAt: -1 })
    .lean<{ removedPhotoHash: string | null }>();
  if (latestRemoval?.removedPhotoHash === hashStoredPhoto(processed)) {
    throw new AppError(400, 'هذه الصورة أزالها المشرف سابقاً — اختر صورة مختلفة');
  }

  const updated = await User.findByIdAndUpdate(
    actor.id,
    { $set: { photo: processed, hasPhoto: true }, $inc: { photoVersion: 1 } },
    { returnDocument: 'after', runValidators: true }
  )
    .select('-passwordHash')
    .lean<UserLean>();
  if (!updated) {
    throw new AppError(404, 'المستخدم غير موجود');
  }

  await writeProfilePhotoAuditRecord({
    actor,
    action: 'set_photo',
    targetUserId: actor.id,
    result: 'success',
  });

  return serializeUser(updated);
}

/** Removes the caller's own photo (T008); fails honestly when none exists. */
export async function removeOwnPhoto(actor: PublicUser): Promise<PublicUser> {
  const current = await User.findById(actor.id).select('hasPhoto').lean<{ hasPhoto: boolean }>();
  if (!current) {
    throw new AppError(404, 'المستخدم غير موجود');
  }
  if (!current.hasPhoto) {
    throw new AppError(400, 'لا توجد صورة شخصية حالياً');
  }

  const updated = await User.findByIdAndUpdate(
    actor.id,
    { $set: { photo: '', hasPhoto: false }, $inc: { photoVersion: 1 } },
    { returnDocument: 'after', runValidators: true }
  )
    .select('-passwordHash')
    .lean<UserLean>();
  if (!updated) {
    throw new AppError(404, 'المستخدم غير موجود');
  }

  await writeProfilePhotoAuditRecord({
    actor,
    action: 'remove_photo',
    targetUserId: actor.id,
    result: 'success',
  });

  return serializeUser(updated);
}

/** Clears the caller's pending moderation notice — the ONLY clearer (M1). */
export async function dismissPhotoRemovalNotice(actor: PublicUser): Promise<PublicUser> {
  const updated = await User.findByIdAndUpdate(
    actor.id,
    { $set: { photoRemovedNoticeAt: null } },
    { returnDocument: 'after', runValidators: true }
  )
    .select('-passwordHash')
    .lean<UserLean>();
  if (!updated) {
    throw new AppError(404, 'المستخدم غير موجود');
  }
  return serializeUser(updated);
}

/**
 * Version-targeted moderation removal (T009, FR-018): the conditional atomic
 * update matches on expectedPhotoVersion; a mismatch writes a
 * version_conflict audit and leaves the newer photo untouched (M1). On
 * success the notification + audit writes follow, and if either fails the
 * document update is compensated — all-or-nothing without transactions
 * (data-model §6, invariant 3).
 */
export async function moderateRemovePhoto(
  actor: PublicUser,
  targetId: string,
  input: ModerationRemoveInput
): Promise<void> {
  if (!mongoose.isValidObjectId(targetId)) {
    throw new AppError(404, 'المستخدم غير موجود');
  }
  const target = await User.findById(targetId)
    .select('+photo')
    .lean<UserLean & { photo: string }>();
  if (!target) {
    throw new AppError(404, 'المستخدم غير موجود');
  }
  if (!target.hasPhoto) {
    throw new AppError(404, 'لا توجد صورة شخصية لهذا المستخدم');
  }

  const removedPhotoHash = hashStoredPhoto(target.photo);

  const updated = await User.findOneAndUpdate(
    { _id: target._id, photoVersion: input.expectedPhotoVersion },
    {
      $set: { photo: '', hasPhoto: false, photoRemovedNoticeAt: new Date() },
      $inc: { photoVersion: 1 },
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    await writeProfilePhotoAuditRecord({
      actor,
      action: 'moderate_remove_photo',
      targetUserId: targetId,
      result: 'version_conflict',
    });
    throw new AppError(409, 'تم تغيير الصورة منذ عرضها — راجع الصورة الجديدة وحاول مجدداً');
  }

  try {
    await notifyProfilePhotoRemoved(target._id.toString());
    await writeProfilePhotoAuditRecord({
      actor,
      action: 'moderate_remove_photo',
      targetUserId: targetId,
      result: 'success',
      removedPhotoHash,
      reason: input.reason ?? null,
    });
  } catch {
    await restorePhotoIfRemovalStands(target);
    throw new AppError(500, 'حدث خطأ غير متوقع، حاول مرة أخرى');
  }
}

/**
 * Compensation for a failed post-removal write (audit m5): restores the
 * removed photo ONLY when the document is still in the exact state the
 * removal left behind (empty photo, hasPhoto=false, photoVersion bumped
 * exactly once). The previous unconditional restore raced with the owner
 * uploading a NEW photo in the meantime — it clobbered the new photo with
 * the moderated one and rewound photoVersion. When a newer state exists
 * the restore is skipped and the newer state wins.
 */
export async function restorePhotoIfRemovalStands(
  target: UserLean & { photo: string }
): Promise<void> {
  await User.findOneAndUpdate(
    {
      _id: target._id,
      photoVersion: target.photoVersion + 1,
      hasPhoto: false,
      photo: '',
    },
    {
      $set: {
        photo: target.photo,
        hasPhoto: target.hasPhoto,
        photoVersion: target.photoVersion,
        photoRemovedNoticeAt: target.photoRemovedNoticeAt,
      },
    }
  );
}

/**
 * Decodes a stored avatar for the bytes route (one of the two enumerated
 * +photo select sites). Returns null for an invalid id, a missing user, a
 * non-active target (M6), no photo, or an undecodable stored value.
 */
export async function getUserPhotoImage(id: string): Promise<UserPhotoImage | null> {
  if (!mongoose.isValidObjectId(id)) {
    return null;
  }
  const user = await User.findById(id)
    .select('+photo status hasPhoto photoVersion')
    .lean<{ photo?: string; status: string; hasPhoto: boolean; photoVersion?: number }>();
  if (!user || user.status !== 'active' || !user.hasPhoto || !user.photo) {
    return null;
  }
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(user.photo);
  if (!match) {
    return null;
  }
  const body = Buffer.from(match[2] ?? '', 'base64');
  if (body.length === 0) {
    return null;
  }
  const etag = `"${createHash('sha256').update(user.photo).digest('hex').slice(0, 32)}"`;
  return { contentType: 'image/jpeg', body, etag, photoVersion: user.photoVersion ?? 0 };
}

/**
 * 128px avatar thumbnail (photo-loading fix): same sharp derivative
 * pattern as the news thumb — produced from the stored 256×256 photo,
 * cached in-process keyed by the SOURCE photo's ETag (a replacement mints
 * a new source ETag, so a stale thumb is unreachable).
 */
const AVATAR_THUMB_CACHE_MAX_ENTRIES = 50;
const avatarThumbCache = new Map<string, UserPhotoImage>();

export async function getUserPhotoThumbImage(id: string): Promise<UserPhotoImage | null> {
  const source = await getUserPhotoImage(id);
  if (!source) {
    return null;
  }
  const cached = avatarThumbCache.get(source.etag);
  if (cached) {
    return cached;
  }
  const body = await sharp(source.body)
    .resize({ width: AVATAR_THUMB_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: AVATAR_THUMB_JPEG_QUALITY })
    .toBuffer();
  const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`;
  const thumb: UserPhotoImage = {
    contentType: 'image/jpeg',
    body,
    etag,
    photoVersion: source.photoVersion,
  };
  avatarThumbCache.set(source.etag, thumb);
  while (avatarThumbCache.size > AVATAR_THUMB_CACHE_MAX_ENTRIES) {
    const oldestKey = avatarThumbCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    avatarThumbCache.delete(oldestKey);
  }
  return thumb;
}

interface PhotoReadDayBucket {
  targets: Set<string>;
  alerted: boolean;
}

const photoReadBuckets = new Map<string, PhotoReadDayBucket>();

/**
 * Bulk-read anomaly counter (T011, FR-019): tracks each reader's DISTINCT
 * photo targets per UTC day; crossing the threshold writes exactly one
 * photo_read_bulk_alert audit record per user per day plus a structured log
 * line with the exact count. Fire-and-forget — reads never fail on it.
 */
export function recordPhotoRead(reader: PublicUser, targetId: string): void {
  const day = new Date().toISOString().slice(0, 10);
  const key = `${reader.id}:${day}`;
  let bucket = photoReadBuckets.get(key);
  if (!bucket) {
    bucket = { targets: new Set<string>(), alerted: false };
    photoReadBuckets.set(key, bucket);
  }
  bucket.targets.add(targetId);
  if (bucket.targets.size > PHOTO_READ_BULK_ALERT_THRESHOLD && !bucket.alerted) {
    bucket.alerted = true;
    const distinctCount = bucket.targets.size;
    console.warn(
      JSON.stringify({
        event: 'photo_read_bulk_alert',
        userId: reader.id,
        distinctCount,
        day,
      })
    );
    void writeProfilePhotoAuditRecord({
      actor: reader,
      action: 'photo_read_bulk_alert',
      targetUserId: reader.id,
      result: 'success',
    }).catch(() => undefined);
  }
}

export interface ApplicantPhotoStamp {
  userPhotoUrl: string | null;
  /** Signed native-<img> render URLs (photo-loading fix). */
  userAvatarSrc: string | null;
  userAvatarThumbSrc: string | null;
  userHasPhoto: boolean;
  userPhotoVersion: number;
}

/**
 * Batch photo resolution for applicant/attendee DTOs (T018, data-model §4.3):
 * ONE User query per list projecting the hasPhoto flag + photoVersion only —
 * never the bytes. Rows without a user account get null/false/0.
 */
export async function attachApplicantPhotos<T extends { user?: unknown }>(
  rows: readonly T[]
): Promise<(T & ApplicantPhotoStamp)[]> {
  const ids = new Set<string>();
  for (const row of rows) {
    const raw = row.user;
    if (raw === null || raw === undefined) {
      continue;
    }
    const id = String(raw);
    if (mongoose.isValidObjectId(id)) {
      ids.add(id);
    }
  }

  const byId = new Map<string, { hasPhoto: boolean; photoVersion: number }>();
  if (ids.size > 0) {
    const users = await User.find({ _id: { $in: [...ids] } })
      .select('hasPhoto photoVersion')
      .lean<{ _id: mongoose.Types.ObjectId; hasPhoto: boolean; photoVersion: number }[]>();
    for (const user of users) {
      byId.set(user._id.toString(), {
        hasPhoto: user.hasPhoto ?? false,
        photoVersion: user.photoVersion ?? 0,
      });
    }
  }

  return rows.map((row) => {
    const raw = row.user;
    const id = raw === null || raw === undefined ? '' : String(raw);
    const found = byId.get(id);
    const hasPhoto = found?.hasPhoto ?? false;
    const photoVersion = found?.photoVersion ?? 0;
    return {
      ...row,
      userPhotoUrl: hasPhoto ? `/api/users/${id}/photo?v=${photoVersion}` : null,
      userAvatarSrc: hasPhoto ? signedUserPhotoPath(id, photoVersion) : null,
      userAvatarThumbSrc: hasPhoto ? signedUserPhotoPath(id, photoVersion, true) : null,
      userHasPhoto: hasPhoto,
      userPhotoVersion: photoVersion,
    };
  });
}
