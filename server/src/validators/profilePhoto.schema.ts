import { z } from 'zod';
import { PHOTO_DATA_URL_PATTERN, PHOTO_UPLOAD_MAX_LENGTH } from '../constants/enums.js';

/**
 * PUT /api/auth/me/photo body (003, contracts §1): the client's cropped
 * 512×512 square data URL. The schema pins the declared-format pattern and
 * the PHOTO_UPLOAD_MAX_LENGTH cap (M11); the pipeline re-verifies the bytes.
 */
export const photoUploadSchema = z.object({
  photo: z
    .string({ error: 'صيغة الصورة غير مدعومة' })
    .max(PHOTO_UPLOAD_MAX_LENGTH, 'صيغة الصورة غير مدعومة')
    .refine((value) => PHOTO_DATA_URL_PATTERN.test(value), {
      message: 'صيغة الصورة غير مدعومة',
    }),
});

export type PhotoUploadInput = z.infer<typeof photoUploadSchema>;

/**
 * DELETE /api/users/:id/photo body (003, contracts §5): the moderation
 * removal is version-targeted (M1) — expectedPhotoVersion is required.
 */
export const moderationRemoveSchema = z.object({
  expectedPhotoVersion: z
    .number({ error: 'رقم إصدار الصورة مطلوب' })
    .int('رقم إصدار الصورة مطلوب')
    .nonnegative('رقم إصدار الصورة مطلوب'),
  reason: z.string().trim().max(500).optional(),
});

export type ModerationRemoveInput = z.infer<typeof moderationRemoveSchema>;
