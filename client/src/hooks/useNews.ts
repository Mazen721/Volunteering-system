import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { extractApiErrorMessage } from '../api/client';
import { fetchNewsDetail, fetchNewsListPage } from '../api/news';
import type { NewsDetailDTO, NewsListItemDTO } from '../types';

// News photos render as native <img> on the DTOs' signed render URLs
// (photoSrc / photoThumbSrc, photo-loading fix) — the authenticated blob
// cache that used to live here is retired; the browser's HTTP cache is now
// the one caching story for photos.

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
