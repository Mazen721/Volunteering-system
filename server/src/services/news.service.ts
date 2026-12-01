import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import sharp from 'sharp';
import {
  NEWS_IMAGE_JPEG_QUALITY,
  NEWS_IMAGE_TARGET_MAX_DIMENSION,
  NEWS_PHOTO_MAX_LENGTH,
  NEWS_THUMB_JPEG_QUALITY,
  NEWS_THUMB_WIDTH,
} from '../constants/enums.js';
import type { ImagePipelineMessages } from './image.service.js';
import { decodeAndVerifyImage, encodeJpegDataUrl } from './image.service.js';
import { NewsItem } from '../models/NewsItem.js';
import type { NewsItemLean, NewsItemLeanWithoutPhoto } from '../models/NewsItem.js';
import { NewsAuditRecord } from '../models/NewsAuditRecord.js';
import type { NewsAuditAction, NewsAuditResult } from '../models/NewsAuditRecord.js';
import type { PublicUser } from './auth.service.js';
import type { NewsCreateInput, NewsCursor, NewsUpdateInput } from '../validators/news.schema.js';
import { encodeNewsCursor, NEWS_NOT_FOUND_MESSAGE } from '../validators/news.schema.js';
import { AppError } from '../utils/errors.js';
import { signedNewsPhotoPath } from '../utils/photoToken.js';

export interface NewsListItemDTO {
  _id: string;
  title: string;
  summary: string;
  date: string;
  sourceUrl: string;
  isExcerpt: boolean;
  photoUrl: string;
  /** Card-size variant served by /:id/photo/thumb (Part D perf fix). */
  photoThumbUrl: string;
  /**
   * Signed render URLs (photo-loading fix): native <img> src values whose
   * `?t=` capability token binds this item's current photoHash. Rendered
   * directly by the browser (HTTP cache, 304s) — no blob fetch.
   */
  photoSrc: string;
  photoThumbSrc: string;
  isNewest: boolean;
}

export interface NewsDetailDTO {
  _id: string;
  title: string;
  summary: string;
  body: string;
  date: string;
  sourceUrl: string;
  isExcerpt: boolean;
  photoUrl: string;
  /** Signed render URL for the full photo (photo-loading fix). */
  photoSrc: string;
  createdAt: string;
  updatedAt: string;
}

export interface NewsAdminDTO extends NewsDetailDTO {
  createdBy: string;
  duplicateSource: boolean;
}

export interface NewsListResult {
  news: NewsListItemDTO[];
  nextCursor: string | null;
  total: number;
}

export interface NewsPhotoImage {
  contentType: string;
  body: Buffer;
  etag: string;
  /**
   * The SOURCE photo's version (its content hash) — for thumbnails this is
   * the full photo's hash, not the thumb's own ETag, because signed URLs
   * bind the source photo's version (photo-loading fix).
   */
  version: string;
}

function assertValidNewsId(id: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(404, NEWS_NOT_FOUND_MESSAGE);
  }
}

/**
 * Canonical source key (T005): deterministic normalization ONLY — scheme/host
 * lowercased, trailing slash stripped from the path, tracking parameters
 * (fbclid, utm_*) dropped, remaining parameters sorted, and the
 * /share/p/<id>/ and /share/<id>/ path forms both normalized to /share/<id>.
 * No network resolution is performed. Empty/unparseable input yields ''.
 */
export function computeSourceKey(sourceUrl: string): string {
  const trimmed = sourceUrl.trim();
  if (!trimmed) {
    return '';
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return '';
  }
  let path = url.pathname;
  const shareMatch = /^\/share\/(?:p\/)?([^/]+)\/?$/.exec(path);
  if (shareMatch) {
    path = `/share/${shareMatch[1]}`;
  } else if (path.length > 1) {
    path = path.replace(/\/+$/, '');
  }
  const params = new URLSearchParams();
  const kept: [string, string][] = [];
  url.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (lowerKey === 'fbclid' || lowerKey.startsWith('utm_')) {
      return;
    }
    kept.push([key, value]);
  });
  kept.sort(([keyA, valueA], [keyB, valueB]) =>
    keyA === keyB ? valueA.localeCompare(valueB) : keyA.localeCompare(keyB)
  );
  for (const [key, value] of kept) {
    params.append(key, value);
  }
  const query = params.toString();
  return `${url.host.toLowerCase()}${path}${query ? `?${query}` : ''}`;
}

/** Finds another item carrying the same non-empty canonical source key. */
export async function findDuplicateBySourceKey(
  sourceKey: string,
  excludeId?: string
): Promise<NewsItemLeanWithoutPhoto | null> {
  if (!sourceKey) {
    return null;
  }
  const filter: Record<string, unknown> = { sourceKey };
  if (excludeId && mongoose.isValidObjectId(excludeId)) {
    filter._id = { $ne: new mongoose.Types.ObjectId(excludeId) };
  }
  return NewsItem.findOne(filter).select('-photo').lean<NewsItemLeanWithoutPhoto>();
}

export async function checkSourceExists(
  url: string,
  excludeId?: string
): Promise<{ exists: boolean; existingId?: string }> {
  const duplicate = await findDuplicateBySourceKey(computeSourceKey(url), excludeId);
  if (!duplicate) {
    return { exists: false };
  }
  return { exists: true, existingId: duplicate._id.toString() };
}

/**
 * Photo pipeline (T006, research §1): decode-verify with sharp — the bytes
 * must actually decode and the decoded format must match the declared data
 * URL type — enforce the dimension/pixel/frame limits, downscale to at most
 * NEWS_IMAGE_TARGET_MAX_DIMENSION, and re-encode as JPEG at
 * NEWS_IMAGE_JPEG_QUALITY (the re-encode strips EXIF). Returns the stored
 * data URL; rejects with an Arabic AppError 400 on any failure.
 */
const NEWS_IMAGE_MESSAGES: ImagePipelineMessages = {
  unsupportedFormat: 'صورة الخبر يجب أن تكون صورة بصيغة مدعومة (jpeg أو png أو webp)',
  emptyData: 'صورة الخبر غير صالحة',
  undecodable: 'صورة الخبر غير صالحة أو تالفة',
  formatMismatch: 'نوع الصورة لا يطابق محتواها الفعلي',
  dimensionsTooLarge: 'أبعاد الصورة تتجاوز الحد المسموح به',
  pixelsTooLarge: 'حجم الصورة بالبكسل يتجاوز الحد المسموح به',
  framesTooLarge: 'عدد إطارات الصورة يتجاوز الحد المسموح به',
  storedTooLarge: 'صورة الخبر أكبر من الحد المسموح به (1 ميجابايت)',
};

export async function processNewsPhoto(dataUrl: string): Promise<string> {
  const { buffer } = await decodeAndVerifyImage(dataUrl, {
    declaredFormats: ['jpeg', 'png', 'webp'],
    messages: NEWS_IMAGE_MESSAGES,
  });
  return encodeJpegDataUrl(buffer, {
    transform: (pipeline) =>
      pipeline.resize(NEWS_IMAGE_TARGET_MAX_DIMENSION, NEWS_IMAGE_TARGET_MAX_DIMENSION, {
        fit: 'inside',
        withoutEnlargement: true,
      }),
    quality: NEWS_IMAGE_JPEG_QUALITY,
    maxLength: NEWS_PHOTO_MAX_LENGTH,
    messages: NEWS_IMAGE_MESSAGES,
  });
}

/**
 * Decodes a stored news photo for the photo route, mirroring
 * getOpportunityCoverImage: SHA-256-derived ETag over the stored data URL.
 */
export async function getNewsPhotoImage(id: string): Promise<NewsPhotoImage | null> {
  if (!mongoose.isValidObjectId(id)) {
    return null;
  }
  const item = await NewsItem.findById(id).select('photo').lean<{ photo?: string }>();
  const dataUrl = item?.photo;
  if (!dataUrl) {
    return null;
  }
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) {
    return null;
  }
  const body = Buffer.from(match[2] ?? '', 'base64');
  if (body.length === 0) {
    return null;
  }
  const version = computeNewsPhotoHash(dataUrl);
  return {
    contentType: match[1] ?? 'application/octet-stream',
    body,
    etag: `"${version}"`,
    version,
  };
}

/**
 * The photo's version (photo-loading fix): the first 32 hex chars of the
 * SHA-256 of the stored data URL — the same value the bytes route exposes
 * as its (quoted) ETag, so a signed URL's version always matches the bytes
 * actually served. Stored on the document at write time (photoHash).
 */
export function computeNewsPhotoHash(dataUrl: string): string {
  return createHash('sha256').update(dataUrl).digest('hex').slice(0, 32);
}

/**
 * Resolves the photoHash for a DTO source row. Rows written after the
 * photo-loading fix carry it; legacy rows (seeded/created before it) fall
 * back to ONE extra query loading only the photo field of the rows that
 * lack a hash, so list rendering stays byte-free in the common case.
 */
async function resolvePhotoHashes<T extends NewsItemLeanWithoutPhoto>(
  rows: readonly T[]
): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  const missingIds: string[] = [];
  for (const row of rows) {
    const id = row._id.toString();
    if (row.photoHash) {
      hashes.set(id, row.photoHash);
    } else {
      missingIds.push(id);
    }
  }
  if (missingIds.length > 0) {
    const withPhotos = await NewsItem.find({ _id: { $in: missingIds } })
      .select('photo')
      .lean<{ _id: mongoose.Types.ObjectId; photo: string }[]>();
    for (const row of withPhotos) {
      hashes.set(row._id.toString(), computeNewsPhotoHash(row.photo));
    }
  }
  return hashes;
}

/**
 * Card-size thumbnail derivative (Part D perf fix): the listing and home
 * cards display the photo at ~400px wide, but the stored photo runs to
 * 2048px / several hundred KB — every card used to download the full body.
 * The derivative is a NEWS_THUMB_WIDTH-wide JPEG produced by sharp from the
 * stored photo, cached in-process keyed by the SOURCE photo's ETag (a photo
 * replacement mints a new source ETag, so a stale thumb is unreachable).
 * The full-size route is untouched and still serves the detail page.
 */
const NEWS_THUMB_CACHE_MAX_ENTRIES = 50;
const newsThumbCache = new Map<string, NewsPhotoImage>();

export async function getNewsPhotoThumbImage(id: string): Promise<NewsPhotoImage | null> {
  const source = await getNewsPhotoImage(id);
  if (!source) {
    return null;
  }
  const cached = newsThumbCache.get(source.etag);
  if (cached) {
    return cached;
  }
  const body = await sharp(source.body)
    .resize({ width: NEWS_THUMB_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: NEWS_THUMB_JPEG_QUALITY })
    .toBuffer();
  const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`;
  const thumb: NewsPhotoImage = {
    contentType: 'image/jpeg',
    body,
    etag,
    version: source.version,
  };
  newsThumbCache.set(source.etag, thumb);
  while (newsThumbCache.size > NEWS_THUMB_CACHE_MAX_ENTRIES) {
    const oldestKey = newsThumbCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    newsThumbCache.delete(oldestKey);
  }
  return thumb;
}

/**
 * Writes one immutable audit record (T003/T008). Successful mutations are
 * recorded here in the service; failed mutation attempts are recorded at the
 * route layer via this same helper. Field NAMES only — never photo data.
 */
export async function writeNewsAuditRecord(input: {
  actor: PublicUser;
  action: NewsAuditAction;
  itemId: string | null;
  sourceKey: string | null;
  result: NewsAuditResult;
  changedFields?: string[];
}): Promise<void> {
  await NewsAuditRecord.create({
    actor: { userId: new mongoose.Types.ObjectId(input.actor.id), role: input.actor.role },
    action: input.action,
    itemId:
      input.itemId && mongoose.isValidObjectId(input.itemId)
        ? new mongoose.Types.ObjectId(input.itemId)
        : null,
    sourceKey: input.sourceKey,
    timestamp: new Date(),
    result: input.result,
    changedFields: input.changedFields ?? [],
  });
}

function toListItemDTO(
  item: NewsItemLeanWithoutPhoto,
  newestId: string | null,
  photoHash: string
): NewsListItemDTO {
  const id = item._id.toString();
  return {
    _id: id,
    title: item.title,
    summary: item.summary,
    date: item.date.toISOString(),
    sourceUrl: item.sourceUrl,
    isExcerpt: item.isExcerpt,
    photoUrl: `/api/news/${id}/photo`,
    photoThumbUrl: `/api/news/${id}/photo/thumb`,
    photoSrc: signedNewsPhotoPath(id, photoHash),
    photoThumbSrc: signedNewsPhotoPath(id, photoHash, true),
    isNewest: newestId !== null && id === newestId,
  };
}

function toDetailDTO(item: NewsItemLeanWithoutPhoto, photoHash: string): NewsDetailDTO {
  const id = item._id.toString();
  return {
    _id: id,
    title: item.title,
    summary: item.summary,
    body: item.body,
    date: item.date.toISOString(),
    sourceUrl: item.sourceUrl,
    isExcerpt: item.isExcerpt,
    photoUrl: `/api/news/${id}/photo`,
    photoSrc: signedNewsPhotoPath(id, photoHash),
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

function toAdminDTO(
  item: NewsItemLeanWithoutPhoto,
  duplicateSource: boolean,
  photoHash: string
): NewsAdminDTO {
  return {
    ...toDetailDTO(item, photoHash),
    createdBy: item.createdBy.toString(),
    duplicateSource,
  };
}

/**
 * Lists news with cursor paging (T007): order date desc, createdAt desc,
 * _id desc; the single global newest item carries isNewest. No faculty
 * scoping anywhere (FR-006).
 */
export async function listNews(query: {
  limit: number;
  cursor?: NewsCursor;
}): Promise<NewsListResult> {
  const { limit, cursor } = query;
  const filter: Record<string, unknown> = {};
  if (cursor) {
    const cursorDate = new Date(cursor.d);
    const cursorCreatedAt = new Date(cursor.c);
    const cursorId = new mongoose.Types.ObjectId(cursor.i);
    filter.$or = [
      { date: { $lt: cursorDate } },
      { date: cursorDate, createdAt: { $lt: cursorCreatedAt } },
      { date: cursorDate, createdAt: cursorCreatedAt, _id: { $lt: cursorId } },
    ];
  }

  const [total, newest, rows] = await Promise.all([
    NewsItem.countDocuments({}),
    NewsItem.findOne({})
      .sort({ date: -1, createdAt: -1, _id: -1 })
      .select('_id')
      .lean<{ _id: mongoose.Types.ObjectId }>(),
    NewsItem.find(filter)
      .select('-photo')
      .sort({ date: -1, createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean<NewsItemLeanWithoutPhoto[]>(),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeNewsCursor({
          d: last.date.toISOString(),
          c: last.createdAt.toISOString(),
          i: last._id.toString(),
        })
      : null;

  const newestId = newest ? newest._id.toString() : null;
  const hashes = await resolvePhotoHashes(pageRows);
  return {
    news: pageRows.map((item) => toListItemDTO(item, newestId, hashes.get(item._id.toString()) ?? '')),
    nextCursor,
    total,
  };
}

export async function getNewsById(id: string): Promise<NewsDetailDTO> {
  assertValidNewsId(id);
  const item = await NewsItem.findById(id).select('-photo').lean<NewsItemLeanWithoutPhoto>();
  if (!item) {
    throw new AppError(404, NEWS_NOT_FOUND_MESSAGE);
  }
  const hashes = await resolvePhotoHashes([item]);
  return toDetailDTO(item, hashes.get(id) ?? '');
}

export async function createNews(
  payload: NewsCreateInput,
  user: PublicUser
): Promise<NewsAdminDTO> {
  const sourceUrl = (payload.sourceUrl ?? '').trim();
  const sourceKey = computeSourceKey(sourceUrl);
  const photo = await processNewsPhoto(payload.photo);
  const duplicate = await findDuplicateBySourceKey(sourceKey);

  const created = await NewsItem.create({
    title: payload.title,
    summary: payload.summary,
    body: payload.body,
    photo,
    photoHash: computeNewsPhotoHash(photo),
    date: payload.date,
    sourceUrl,
    sourceKey,
    isExcerpt: payload.isExcerpt ?? false,
    createdBy: new mongoose.Types.ObjectId(user.id),
    updatedBy: new mongoose.Types.ObjectId(user.id),
  });

  await writeNewsAuditRecord({
    actor: user,
    action: 'create',
    itemId: created._id.toString(),
    sourceKey: sourceKey || null,
    result: 'success',
  });

  const item = await NewsItem.findById(created._id)
    .select('-photo')
    .lean<NewsItemLeanWithoutPhoto>();
  if (!item) {
    throw new AppError(404, NEWS_NOT_FOUND_MESSAGE);
  }
  return toAdminDTO(item, duplicate !== null, item.photoHash ?? computeNewsPhotoHash(photo));
}

export async function updateNews(
  id: string,
  payload: NewsUpdateInput,
  user: PublicUser
): Promise<NewsAdminDTO> {
  assertValidNewsId(id);
  const existing = await NewsItem.findById(id).lean<NewsItemLean>();
  if (!existing) {
    throw new AppError(404, NEWS_NOT_FOUND_MESSAGE);
  }

  // Cross-field rule against the MERGED result (contracts §2, FR-016): an
  // excerpt item must always keep a source link.
  const nextSourceUrl =
    payload.sourceUrl !== undefined ? (payload.sourceUrl ?? '').trim() : existing.sourceUrl;
  const nextIsExcerpt = payload.isExcerpt !== undefined ? payload.isExcerpt : existing.isExcerpt;
  if (nextIsExcerpt && !nextSourceUrl) {
    throw new AppError(400, 'رابط المصدر مطلوب عند نشر مقتطف من الخبر');
  }

  const updates: Record<string, unknown> = {};
  const changedFields: string[] = [];

  if (payload.title !== undefined && payload.title !== existing.title) {
    updates.title = payload.title;
    changedFields.push('title');
  }
  if (payload.summary !== undefined && payload.summary !== existing.summary) {
    updates.summary = payload.summary;
    changedFields.push('summary');
  }
  if (payload.body !== undefined && payload.body !== existing.body) {
    updates.body = payload.body;
    changedFields.push('body');
  }
  if (payload.date !== undefined && payload.date.getTime() !== existing.date.getTime()) {
    updates.date = payload.date;
    changedFields.push('date');
  }
  if (payload.photo !== undefined) {
    const processed = await processNewsPhoto(payload.photo);
    if (processed !== existing.photo) {
      updates.photo = processed;
      updates.photoHash = computeNewsPhotoHash(processed);
      changedFields.push('photo');
    }
  }
  let nextSourceKey = existing.sourceKey;
  if (payload.sourceUrl !== undefined && nextSourceUrl !== existing.sourceUrl) {
    updates.sourceUrl = nextSourceUrl;
    nextSourceKey = computeSourceKey(nextSourceUrl);
    updates.sourceKey = nextSourceKey;
    changedFields.push('sourceUrl');
  }
  if (payload.isExcerpt !== undefined && payload.isExcerpt !== existing.isExcerpt) {
    updates.isExcerpt = payload.isExcerpt;
    changedFields.push('isExcerpt');
  }

  const duplicate = await findDuplicateBySourceKey(nextSourceKey, id);

  const updated = await NewsItem.findByIdAndUpdate(
    existing._id,
    { $set: { ...updates, updatedBy: new mongoose.Types.ObjectId(user.id) } },
    { returnDocument: 'after', runValidators: true }
  )
    .select('-photo')
    .lean<NewsItemLeanWithoutPhoto>();
  if (!updated) {
    throw new AppError(404, NEWS_NOT_FOUND_MESSAGE);
  }

  await writeNewsAuditRecord({
    actor: user,
    action: 'update',
    itemId: id,
    sourceKey: nextSourceKey || null,
    result: 'success',
    changedFields,
  });

  const hashes = await resolvePhotoHashes([updated]);
  return toAdminDTO(updated, duplicate !== null, hashes.get(id) ?? '');
}

export async function deleteNews(id: string, user: PublicUser): Promise<void> {
  assertValidNewsId(id);
  const existing = await NewsItem.findById(id).select('-photo').lean<NewsItemLeanWithoutPhoto>();
  if (!existing) {
    throw new AppError(404, NEWS_NOT_FOUND_MESSAGE);
  }
  await NewsItem.deleteOne({ _id: existing._id });
  await writeNewsAuditRecord({
    actor: user,
    action: 'delete',
    itemId: id,
    sourceKey: existing.sourceKey || null,
    result: 'success',
  });
}
