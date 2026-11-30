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

// ── Persistent layer (Part D perf fix) ─────────────────────────────────────
// The in-memory Map dies on every page refresh, and the photo routes answer
// `private, max-age=0, must-revalidate` to Authorization-bearing requests,
// which the browser HTTP cache will not reuse — so a refresh used to
// re-download every photo body in full. The Cache API layer below survives
// refreshes: it stores the blob plus its ETag (in a custom header), and a
// later visit revalidates with that ETag — a 304 keeps the persisted blob,
// exactly the in-session contract above, now across sessions too. This is
// the ONE caching story for both news photos and (versioned) avatar photos.
// Everything is feature-detected and failure-silent: no Cache API (jsdom,
// older browsers, private mode) simply falls back to the network flow.
export const PHOTO_BLOB_CACHE_NAME = 'dorak-photo-blobs-v1';
const PHOTO_BLOB_CACHE_MAX_ENTRIES = 200;
const PHOTO_ETAG_HEADER = 'x-photo-etag';

function getCacheStorage(): CacheStorage | null {
  try {
    return typeof caches !== 'undefined' ? caches : null;
  } catch {
    return null;
  }
}

/**
 * Cache API entries are keyed by absolute URL, and Chromium does not match a
 * path-only relative key against them (verified live: match('/api/…') misses
 * while match(absoluteUrl) hits). Normalise every key to an absolute URL
 * against the page origin before touching the Cache API.
 */
function toCacheKey(photoUrl: string): string {
  try {
    return new URL(photoUrl, window.location.origin).href;
  } catch {
    return photoUrl;
  }
}

async function readPersistedBlob(
  photoUrl: string
): Promise<{ blob: Blob; etag: string | null } | null> {
  const storage = getCacheStorage();
  if (!storage) return null;
  try {
    const cache = await storage.open(PHOTO_BLOB_CACHE_NAME);
    const response = await cache.match(toCacheKey(photoUrl));
    if (!response) return null;
    const blob = await response.blob();
    return { blob, etag: response.headers.get(PHOTO_ETAG_HEADER) };
  } catch {
    return null;
  }
}

async function persistBlob(photoUrl: string, blob: Blob, etag: string | null): Promise<void> {
  const storage = getCacheStorage();
  if (!storage) return;
  try {
    const cache = await storage.open(PHOTO_BLOB_CACHE_NAME);
    await cache.put(
      toCacheKey(photoUrl),
      new Response(blob, {
        headers: {
          'Content-Type': blob.type || 'application/octet-stream',
          ...(etag ? { [PHOTO_ETAG_HEADER]: etag } : {}),
        },
      })
    );
    const keys = await cache.keys();
    for (const key of keys.slice(0, Math.max(0, keys.length - PHOTO_BLOB_CACHE_MAX_ENTRIES))) {
      await cache.delete(key);
    }
  } catch {
    // Persistence is an optimisation only; the in-memory flow already worked.
  }
}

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
  inFlight.clear();
}

export function getPhotoBlobCacheSize(): number {
  return photoCache.size;
}

// Concurrent renders of the same photo (a listing of cards, an attendee list
// repeating one avatar) share ONE in-flight fetch instead of racing
// duplicate downloads of the same body.
const inFlight = new Map<string, Promise<string | null>>();

/**
 * Resolves a versioned photoUrl to a renderable object URL through the blob
 * cache: a cached entry is revalidated with If-None-Match (304 keeps the
 * cached object URL; 200 replaces it, revoking the old URL); an uncached
 * photo is fetched once and stored with its ETag. On failure the cached URL
 * is returned when one exists, otherwise null.
 */
export function fetchPhotoObjectUrl(photoUrl: string): Promise<string | null> {
  if (!photoUrl) return Promise.resolve(null);
  const pending = inFlight.get(photoUrl);
  if (pending) return pending;
  const promise = resolvePhotoObjectUrl(photoUrl).finally(() => {
    inFlight.delete(photoUrl);
  });
  inFlight.set(photoUrl, promise);
  return promise;
}

async function resolvePhotoObjectUrl(photoUrl: string): Promise<string | null> {
  const cached = photoCache.get(photoUrl);
  if (cached) {
    const result = await fetchNewsPhotoBlob(photoUrl, cached.etag);
    if (result.status === 304) {
      touchCacheEntry(photoUrl, cached);
      return cached.objectUrl;
    }
    if (result.status === 200 && result.blob) {
      return storeFetchedBlob(photoUrl, result.blob, result.etag, cached.objectUrl);
    }
    return cached.objectUrl;
  }

  // Memory miss (e.g. right after a page refresh): a persisted blob turns
  // the visit into a cheap ETag revalidation instead of a full re-download.
  const persisted = await readPersistedBlob(photoUrl);
  if (persisted) {
    const result = await fetchNewsPhotoBlob(photoUrl, persisted.etag).catch(() => null);
    if (result && result.status === 200 && result.blob) {
      return storeFetchedBlob(photoUrl, result.blob, result.etag, null);
    }
    // 304 (still current) or a failed revalidation: the persisted blob is
    // the best available copy — render it, mirroring the failure fallback
    // of the in-memory layer above.
    const objectUrl = URL.createObjectURL(persisted.blob);
    storeCacheEntry(photoUrl, { etag: persisted.etag, objectUrl });
    return objectUrl;
  }

  const result = await fetchNewsPhotoBlob(photoUrl, null);
  if (result.status === 200 && result.blob) {
    return storeFetchedBlob(photoUrl, result.blob, result.etag, null);
  }
  return null;
}

function storeFetchedBlob(
  photoUrl: string,
  blob: Blob,
  etag: string | null,
  previousObjectUrl: string | null
): string {
  const objectUrl = URL.createObjectURL(blob);
  if (previousObjectUrl) URL.revokeObjectURL(previousObjectUrl);
  storeCacheEntry(photoUrl, { etag, objectUrl });
  void persistBlob(photoUrl, blob, etag);
  return objectUrl;
}
