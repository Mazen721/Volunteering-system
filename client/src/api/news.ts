import { apiClient } from './client';
import { NEWS_FETCH_CLIENT_TIMEOUT_MS } from '../constants/enums';
import type {
  NewsAdminResponse,
  NewsCreatePayload,
  NewsDetailResponse,
  NewsFetchPreviewResponse,
  NewsListResponse,
  NewsSourceExistsResponse,
  NewsUpdatePayload,
} from '../types';

export interface NewsPhotoResult {
  status: number;
  blob: Blob | null;
  etag: string | null;
}

/** Fetches one cursor page of the news listing (one page per call, C-04). */
export async function fetchNewsListPage(
  cursor?: string | null,
  limit?: number
): Promise<NewsListResponse> {
  const params: Record<string, string | number> = {};
  if (limit != null) params.limit = limit;
  if (cursor) params.cursor = cursor;
  const response = await apiClient.get<NewsListResponse>('/news', { params });
  return response.data;
}

/** Fetches one news item's full detail DTO. */
export async function fetchNewsDetail(id: string): Promise<NewsDetailResponse> {
  const response = await apiClient.get<NewsDetailResponse>(`/news/${id}`);
  return response.data;
}

/**
 * Loads a news photo through the authenticated API client as a blob
 * (research §1, C1): `photoUrl` is an `/api/...` path, so the `/api` prefix
 * is stripped before handing it to the client whose baseURL already ends
 * with `/api`. A cached ETag is sent as `If-None-Match`; a `304` is a
 * successful outcome here, so it is accepted alongside 2xx statuses.
 */
/** Creates (and immediately publishes) a news item — admin only. */
export async function createNewsItem(payload: NewsCreatePayload): Promise<NewsAdminResponse> {
  const response = await apiClient.post<NewsAdminResponse>('/news', payload);
  return response.data;
}

/** Updates a news item with PATCH-matrix semantics — admin only. */
export async function updateNewsItem(
  id: string,
  payload: NewsUpdatePayload
): Promise<NewsAdminResponse> {
  const response = await apiClient.patch<NewsAdminResponse>(
    `/news/${encodeURIComponent(id)}`,
    payload
  );
  return response.data;
}

/** Hard-deletes a news item — admin only. */
export async function deleteNewsItem(id: string): Promise<void> {
  await apiClient.delete(`/news/${encodeURIComponent(id)}`);
}

/**
 * Fetches a Facebook-post preview for the admin form — admin only, persists
 * nothing. The client timeout (20s) sits above the server's 15s deadline.
 */
export async function fetchNewsPreview(url: string): Promise<NewsFetchPreviewResponse> {
  const response = await apiClient.post<NewsFetchPreviewResponse>(
    '/news/fetch-preview',
    { url },
    { timeout: NEWS_FETCH_CLIENT_TIMEOUT_MS }
  );
  return response.data;
}

/** Pre-submit canonical duplicate check — admin only, read-only. */
export async function checkNewsSourceExists(
  url: string,
  excludeId?: string
): Promise<NewsSourceExistsResponse> {
  const params: Record<string, string> = { url };
  if (excludeId) params.excludeId = excludeId;
  const response = await apiClient.get<NewsSourceExistsResponse>('/news/source-exists', {
    params,
  });
  return response.data;
}

export async function fetchNewsPhotoBlob(
  photoUrl: string,
  etag?: string | null
): Promise<NewsPhotoResult> {
  const path = photoUrl.replace(/^\/api(?=\/)/, '');
  const response = await apiClient.get<Blob>(path, {
    responseType: 'blob',
    headers: etag ? { 'If-None-Match': etag } : undefined,
    validateStatus: (status) => (status >= 200 && status < 300) || status === 304,
  });
  const etagHeader = response.headers?.etag;
  return {
    status: response.status,
    blob: response.status === 200 ? response.data : null,
    etag: typeof etagHeader === 'string' && etagHeader ? etagHeader : null,
  };
}
