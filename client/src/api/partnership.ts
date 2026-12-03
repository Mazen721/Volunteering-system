import { apiClient } from './client';
import type { PartnershipRequestStatus } from '../constants/enums';
import type {
  PartnershipConvertResponse,
  PartnershipDetailResponse,
  PartnershipListResponse,
  PartnershipSubmitPayload,
  PartnershipUpdatePayload,
} from '../types';

/**
 * Submits the PUBLIC partnership form («طلب شراكة»). The endpoint needs no
 * session; the apiClient interceptor simply sends no Authorization header
 * when no token is stored.
 */
export async function submitPartnershipRequest(
  payload: PartnershipSubmitPayload
): Promise<{ message: string }> {
  const response = await apiClient.post<{ message: string }>('/partnership-requests', payload);
  return response.data;
}

/** Admin list of partnership requests, newest first, optional status filter. */
export async function fetchPartnershipRequests(
  status?: PartnershipRequestStatus
): Promise<PartnershipListResponse> {
  const response = await apiClient.get<PartnershipListResponse>('/partnership-requests', {
    params: status ? { status } : undefined,
  });
  return response.data;
}

/** One partnership request for the admin detail page. */
export async function fetchPartnershipRequest(id: string): Promise<PartnershipDetailResponse> {
  const response = await apiClient.get<PartnershipDetailResponse>(
    `/partnership-requests/${encodeURIComponent(id)}`
  );
  return response.data;
}

/** Admin review update: status and/or internal notes. */
export async function updatePartnershipRequest(
  id: string,
  payload: PartnershipUpdatePayload
): Promise<PartnershipDetailResponse> {
  const response = await apiClient.patch<PartnershipDetailResponse>(
    `/partnership-requests/${encodeURIComponent(id)}`,
    payload
  );
  return response.data;
}

/** Hard-deletes a partnership request — admin only. */
export async function deletePartnershipRequest(id: string): Promise<void> {
  await apiClient.delete(`/partnership-requests/${encodeURIComponent(id)}`);
}

/** Converts a request into a prefilled DRAFT opportunity — admin only. */
export async function convertPartnershipRequest(
  id: string
): Promise<PartnershipConvertResponse> {
  const response = await apiClient.post<PartnershipConvertResponse>(
    `/partnership-requests/${encodeURIComponent(id)}/convert`
  );
  return response.data;
}
