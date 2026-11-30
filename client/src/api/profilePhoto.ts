import { isAxiosError } from 'axios';
import { apiClient } from './client';
import type { AuthUser } from '../types';

interface UserResponse {
  user: AuthUser;
}

/** Uploads the cropped 512×512 JPEG data URL as the caller's profile photo. */
export async function uploadMyPhoto(photoDataUrl: string): Promise<AuthUser> {
  const response = await apiClient.put<UserResponse>('/auth/me/photo', { photo: photoDataUrl });
  return response.data.user;
}

/** Removes the caller's own profile photo. */
export async function removeMyPhoto(): Promise<AuthUser> {
  const response = await apiClient.delete<UserResponse>('/auth/me/photo');
  return response.data.user;
}

/**
 * Admin moderation removal (FR-018): version-targeted — the server removes
 * only the photo version the admin judged (`expectedPhotoVersion`); a stale
 * version fails 409 and the newer photo survives.
 */
export async function moderateRemovePhoto(
  userId: string,
  expectedPhotoVersion: number,
  reason?: string
): Promise<void> {
  const trimmedReason = reason?.trim();
  await apiClient.delete(`/users/${encodeURIComponent(userId)}/photo`, {
    data: {
      expectedPhotoVersion,
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    },
  });
}

/** True when a moderation removal failed with the 409 version conflict. */
export function isModerationConflict(error: unknown): boolean {
  return isAxiosError(error) && error.response?.status === 409;
}

/** Dismisses the moderation-removal notice (the only clearer of the flag, M1). */
export async function dismissPhotoRemovalNotice(): Promise<AuthUser> {
  const response = await apiClient.post<UserResponse>('/auth/me/photo-removal-notice/dismiss');
  return response.data.user;
}
