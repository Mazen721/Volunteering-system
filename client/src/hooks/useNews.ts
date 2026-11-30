import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { extractApiErrorMessage } from '../api/client';
import { fetchNewsDetail, fetchNewsListPage, fetchNewsPhotoBlob } from '../api/news';
import type { NewsDetailDTO, NewsListItemDTO } from '../types';

// ── Authenticated blob photo cache (research §1, C1 + Analyze M-09) ────────
// A module-level Map keyed by photoUrl storing { etag, objectUrl }, capacity
// 50 entries with LRU eviction (evicting revokes the evicted object URL).
// Component unmount never revokes while an entry is cached; revalidation
// sends the cached ETag as If-None-Match and a 304 reuses the cached entry.

export const NEWS_PHOTO_CACHE_MAX_ENTRIES = 50;

interface NewsPhotoCacheEntry {
  etag: string | null;
  objectUrl: string;
}

const newsPhotoCache = new Map<string, NewsPhotoCacheEntry>();

function touchCacheEntry(photoUrl: string, entry: NewsPhotoCacheEntry): void {
  // Re-insert so Map order reflects recency (oldest entry is first).
  newsPhotoCache.delete(photoUrl);
  newsPhotoCache.set(photoUrl, entry);
}

function storeCacheEntry(photoUrl: string, entry: NewsPhotoCacheEntry): void {
  touchCacheEntry(photoUrl, entry);
  while (newsPhotoCache.size > NEWS_PHOTO_CACHE_MAX_ENTRIES) {
    const oldestKey = newsPhotoCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    const oldest = newsPhotoCache.get(oldestKey);
    newsPhotoCache.delete(oldestKey);
    if (oldest) URL.revokeObjectURL(oldest.objectUrl);
  }
}

/** Drops every cached photo (revoking object URLs). Used by tests. */
export function clearNewsPhotoCache(): void {
  for (const entry of newsPhotoCache.values()) {
    URL.revokeObjectURL(entry.objectUrl);
  }
  newsPhotoCache.clear();
}

export function getNewsPhotoCacheSize(): number {
  return newsPhotoCache.size;
}

/**
 * Resolves a news photoUrl to a renderable object URL through the blob
 * cache: a cached entry is revalidated with If-None-Match (304 keeps the
 * cached object URL; 200 replaces it, revoking the old URL); an uncached
 * photo is fetched once and stored with its ETag.
 */
export async function loadNewsPhotoObjectUrl(photoUrl: string): Promise<string | null> {
  if (!photoUrl) return null;
  const cached = newsPhotoCache.get(photoUrl);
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

/** React binding for loadNewsPhotoObjectUrl; unmount does not revoke. */
export function useNewsPhoto(photoUrl: string | null | undefined): string | null {
  const [result, setResult] = useState<{ forUrl: string; objectUrl: string | null } | null>(null);

  useEffect(() => {
    if (!photoUrl) return;
    let cancelled = false;
    loadNewsPhotoObjectUrl(photoUrl)
      .then((url) => {
        if (!cancelled) setResult({ forUrl: photoUrl, objectUrl: url });
      })
      .catch(() => {
        if (!cancelled) setResult({ forUrl: photoUrl, objectUrl: null });
      });
    return () => {
      cancelled = true;
    };
  }, [photoUrl]);

  return result && result.forUrl === photoUrl ? result.objectUrl : null;
}

// ── Listing hook: cursor load-more, one page per activation (C-04) ─────────

export interface UseNewsListResult {
  items: NewsListItemDTO[];
  total: number;
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: string;
  loadMore: () => void;
  retry: () => void;
  /** Removes one item from local state (manage-page delete, T054). */
  removeItem: (id: string) => void;
}

export function useNewsList(limit?: number): UseNewsListResult {
  const [items, setItems] = useState<NewsListItemDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const cursorRef = useRef<string | null>(null);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    cursorRef.current = null;
    fetchNewsListPage(null, limit)
      .then((data) => {
        if (cancelled) return;
        setItems(data.news);
        setTotal(data.total);
        setNextCursor(data.nextCursor);
        cursorRef.current = data.nextCursor;
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [limit, reloadKey]);

  const loadMore = useCallback(() => {
    const cursor = cursorRef.current;
    if (!cursor || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    fetchNewsListPage(cursor, limit)
      .then((data) => {
        setItems((prev) => [...prev, ...data.news]);
        setTotal(data.total);
        setNextCursor(data.nextCursor);
        cursorRef.current = data.nextCursor;
      })
      .catch((err: unknown) => {
        setError(extractApiErrorMessage(err));
      })
      .finally(() => {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      });
  }, [limit]);

  const retry = useCallback(() => {
    setLoading(true);
    setError('');
    setReloadKey((key) => key + 1);
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item._id !== id));
    setTotal((prev) => Math.max(0, prev - 1));
  }, []);

  return { items, total, nextCursor, loading, loadingMore, error, loadMore, retry, removeItem };
}

// ── Detail hook ─────────────────────────────────────────────────────────────

export type NewsDetailStatus = 'loading' | 'success' | 'not-found' | 'error';

export interface UseNewsDetailResult {
  item: NewsDetailDTO | null;
  status: NewsDetailStatus;
  error: string;
  retry: () => void;
}

export function useNewsDetail(id: string | undefined): UseNewsDetailResult {
  const [item, setItem] = useState<NewsDetailDTO | null>(null);
  const [status, setStatus] = useState<NewsDetailStatus>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    fetchNewsDetail(id)
      .then((data) => {
        if (cancelled) return;
        setItem(data.news);
        setStatus('success');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (axios.isAxiosError(err) && err.response?.status === 404) {
          setStatus('not-found');
        } else {
          setError(extractApiErrorMessage(err));
          setStatus('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id, reloadKey]);

  const retry = useCallback(() => {
    setStatus('loading');
    setError('');
    setReloadKey((key) => key + 1);
  }, []);

  return { item, status: id ? status : 'not-found', error, retry };
}
