import { fetchNewsPhotoBlob } from '../api/news';

// ── Shared authenticated blob photo cache (003 research §1, C1/M23) ────────
// Extracted from 002's hooks/useNews.ts, behaviour-identical except the LRU
// capacity (150 entries, Goldfish M23). A module-level Map keyed by the full
// versioned photoUrl storing { etag, objectUrl }; evicting revokes the
// evicted object URL. Component unmount never revokes while an entry is
// cached; revalidation sends the cached ETag as If-None-Match and a 304
// reuses the cached entry (required because photo routes are no-store).

export const PHOTO_CACHE_MAX_ENTRIES = 150;

interface PhotoCacheEntry {
  etag: string | null;
  objectUrl: string;
}

const photoCache = new Map<string, PhotoCacheEntry>();

function touchCacheEntry(photoUrl: string, entry: PhotoCacheEntry): void {
  // Re-insert so Map order reflects recency (oldest entry is first).
  photoCache.delete(photoUrl);
  photoCache.set(photoUrl, entry);
}

function storeCacheEntry(photoUrl: string, entry: PhotoCacheEntry): void {
  touchCacheEntry(photoUrl, entry);
  while (photoCache.size > PHOTO_CACHE_MAX_ENTRIES) {
    const oldestKey = photoCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    const oldest = photoCache.get(oldestKey);
    photoCache.delete(oldestKey);
    if (oldest) URL.revokeObjectURL(oldest.objectUrl);
  }
}

/** Drops every cached photo (revoking object URLs). Used by tests. */
export function clearPhotoBlobCache(): void {
  for (const entry of photoCache.values()) {
    URL.revokeObjectURL(entry.objectUrl);
  }
  photoCache.clear();
}

export function getPhotoBlobCacheSize(): number {
  return photoCache.size;
}

/**
 * Resolves a versioned photoUrl to a renderable object URL through the blob
 * cache: a cached entry is revalidated with If-None-Match (304 keeps the
 * cached object URL; 200 replaces it, revoking the old URL); an uncached
 * photo is fetched once and stored with its ETag. On failure the cached URL
 * is returned when one exists, otherwise null.
 */
export async function fetchPhotoObjectUrl(photoUrl: string): Promise<string | null> {
  if (!photoUrl) return null;
  const cached = photoCache.get(photoUrl);
  const result = await fetchNewsPhotoBlob(photoUrl, cached?.etag);
  if (result.status === 304 && cached) {
    touchCacheEntry(photoUrl, cached);
    return cached.objectUrl;
  }
  if (result.status === 200 && result.blob) {
    const objectUrl = URL.createObjectURL(result.blob);
    if (cached) URL.revokeObjectURL(cached.objectUrl);
    storeCacheEntry(photoUrl, { etag: result.etag, objectUrl });
    return objectUrl;
  }
  return cached?.objectUrl ?? null;
}
