import { z } from 'zod';
import {
  EGYPTIAN_MOBILE_PATTERN,
  PARTNERSHIP_ORG_TYPES,
  PARTNERSHIP_REQUEST_STATUSES,
  PARTNERSHIP_SUPPORT_TYPES,
} from '../constants/enums.js';
import { parseCairoDateTime } from '../utils/cairoTime.js';

/**
 * Parses timezone-less date strings as Africa/Cairo wall-clock dates and
 * rejects invalid dates (same convention as the opportunity schema).
 */
function cairoDateSchema(message: string) {
  return z.preprocess(
    (value) => (typeof value === 'string' ? parseCairoDateTime(value) : value),
    z.date({ error: message }).refine((date) => !Number.isNaN(date.getTime()), { message })
  );
}

/**
 * Public partnership-request submission («طلب شراكة»). The `website` field is
 * a honeypot: legitimate visitors never see or fill it, so the route answers
 * a fake success and stores nothing when it arrives non-empty.
 */
export const partnershipCreateSchema = z.object({
  orgName: z
    .string({ error: 'اسم الجهة مطلوب' })
    .trim()
    .min(2, 'اسم الجهة يجب أن لا يقل عن حرفين'),
  orgType: z.enum(PARTNERSHIP_ORG_TYPES, { error: 'نوع الجهة غير صالح' }),
  contactName: z
    .string({ error: 'اسم المسؤول مطلوب' })
    .trim()
    .min(2, 'اسم المسؤول يجب أن لا يقل عن حرفين'),
  phone: z
    .string({ error: 'رقم الموبايل مطلوب' })
    .trim()
    .regex(EGYPTIAN_MOBILE_PATTERN, 'رقم الموبايل غير صالح — أدخل رقماً مصرياً صحيحاً من 11 رقماً'),
  email: z
    .string()
    .trim()
    .email('البريد الإلكتروني غير صالح')
    .transform((email) => email.toLowerCase())
    .optional()
    .or(z.literal(''))
    .transform((value) => (value ? value : undefined)),
  activityTitle: z
    .string({ error: 'عنوان النشاط التطوعي مطلوب' })
    .trim()
    .min(3, 'عنوان النشاط يجب أن لا يقل عن 3 أحرف'),
  activityDescription: z
    .string({ error: 'وصف النشاط مطلوب' })
    .trim()
    .min(10, 'وصف النشاط يجب أن لا يقل عن 10 أحرف'),
  location: z
    .string({ error: 'مكان النشاط مطلوب' })
    .trim()
    .min(3, 'مكان النشاط يجب أن لا يقل عن 3 أحرف'),
  proposedDate: cairoDateSchema('التاريخ المقترح غير صالح'),
  volunteersNeeded: z
    .number({ error: 'عدد المتطوعين المطلوب يجب أن يكون رقماً' })
    .int('عدد المتطوعين المطلوب يجب أن يكون عدداً صحيحاً')
    .positive('عدد المتطوعين المطلوب يجب أن يكون أكبر من صفر')
    .optional(),
  supportTypes: z
    .array(z.enum(PARTNERSHIP_SUPPORT_TYPES, { error: 'نوع الدعم المطلوب غير صالح' }), {
      error: 'يجب اختيار نوع دعم واحد على الأقل',
    })
    .min(1, 'يجب اختيار نوع دعم واحد على الأقل')
    .transform((values) => Array.from(new Set(values))),
  notes: z.string().trim().max(2000, 'الملاحظات أطول من الحد المسموح').optional(),
  website: z.string().optional(),
});

/** Admin review update: status and/or internal notes only. */
export const partnershipUpdateSchema = z
  .object({
    status: z.enum(PARTNERSHIP_REQUEST_STATUSES, { error: 'حالة الطلب غير صالحة' }).optional(),
    internalNotes: z
      .string()
      .trim()
      .max(2000, 'الملاحظات الداخلية أطول من الحد المسموح')
      .optional(),
  })
  .refine((payload) => Object.keys(payload).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتحديث',
  });

/** Admin list query: optional status filter. */
export const partnershipListQuerySchema = z.object({
  status: z.enum(PARTNERSHIP_REQUEST_STATUSES, { error: 'حالة الطلب غير صالحة' }).optional(),
});

export type PartnershipCreateInput = z.infer<typeof partnershipCreateSchema>;
export type PartnershipUpdateInput = z.infer<typeof partnershipUpdateSchema>;
export type PartnershipListQueryInput = z.infer<typeof partnershipListQuerySchema>;
