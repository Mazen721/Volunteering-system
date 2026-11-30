import { z } from 'zod';
import {
  CUSTOM_COVER_DATA_URL_PATTERN,
  NEWS_LIST_MAX_LIMIT,
  NEWS_PHOTO_MAX_LENGTH,
  NEWS_URL_MAX_LENGTH,
} from '../constants/enums.js';

export const NEWS_NOT_FOUND_MESSAGE = 'الخبر غير موجود';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parses a news date to UTC noon of its calendar day (research §5).
 * The admin form sends a date-input value 'YYYY-MM-DD', which is taken
 * directly; a full ISO datetime is also accepted by converting it to its
 * UTC calendar day. Returns null for anything unparseable or impossible
 * (e.g. 2026-02-31).
 */
export function parseNewsDateToUtcNoon(value: string): Date | null {
  const trimmed = value.trim();
  let year: number;
  let month: number;
  let day: number;
  const dateOnly = DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnly) {
    year = Number(dateOnly[1]);
    month = Number(dateOnly[2]);
    day = Number(dateOnly[3]);
  } else {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    year = parsed.getUTCFullYear();
    month = parsed.getUTCMonth() + 1;
    day = parsed.getUTCDate();
  }
  const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function newsDateSchema(message: string) {
  return z.preprocess(
    (value) =>
      typeof value === 'string' ? (parseNewsDateToUtcNoon(value) ?? new Date(Number.NaN)) : value,
    z.date({ error: message }).refine((date) => !Number.isNaN(date.getTime()), { message })
  );
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

const sourceUrlValueSchema = z
  .string({ error: 'رابط المصدر غير صالح' })
  .trim()
  .max(NEWS_URL_MAX_LENGTH, 'رابط المصدر أطول من الحد المسموح به')
  .refine((value) => value === '' || isHttpUrl(value), {
    message: 'رابط المصدر يجب أن يكون رابطاً صالحاً يبدأ بـ http أو https',
  });

const photoSchema = z
  .string({ error: 'صورة الخبر مطلوبة' })
  .min(1, 'صورة الخبر مطلوبة')
  .max(NEWS_PHOTO_MAX_LENGTH, 'صورة الخبر أكبر من الحد المسموح به (1 ميجابايت)')
  .refine((value) => CUSTOM_COVER_DATA_URL_PATTERN.test(value), {
    message: 'صورة الخبر يجب أن تكون صورة بصيغة مدعومة (jpeg أو png أو webp)',
  });

const titleSchema = z
  .string({ error: 'عنوان الخبر مطلوب' })
  .trim()
  .min(1, 'عنوان الخبر مطلوب')
  .max(200, 'عنوان الخبر يجب ألا يتجاوز 200 حرف');

const summarySchema = z
  .string({ error: 'ملخص الخبر مطلوب' })
  .trim()
  .min(1, 'ملخص الخبر مطلوب')
  .max(300, 'ملخص الخبر يجب ألا يتجاوز 300 حرف');

const bodySchema = z
  .string({ error: 'نص الخبر مطلوب' })
  .trim()
  .min(1, 'نص الخبر مطلوب')
  .max(20_000, 'نص الخبر يجب ألا يتجاوز 20000 حرف');

export const newsCreateSchema = z
  .object({
    title: titleSchema,
    summary: summarySchema,
    body: bodySchema,
    photo: photoSchema,
    date: newsDateSchema('تاريخ الخبر غير صالح'),
    sourceUrl: sourceUrlValueSchema.optional(),
    isExcerpt: z.boolean({ error: 'قيمة المقتطف غير صالحة' }).optional(),
  })
  .superRefine((payload, context) => {
    if (payload.isExcerpt === true && !(payload.sourceUrl ?? '').trim()) {
      context.addIssue({
        code: 'custom',
        path: ['sourceUrl'],
        message: 'رابط المصدر مطلوب عند نشر مقتطف من الخبر',
      });
    }
  });

/**
 * PATCH matrix (contracts §2): omit = unchanged; null/'' rejected for
 * title/summary/body/date/photo/isExcerpt; sourceUrl null/'' clears it
 * (subject to the isExcerpt cross-field rule, completed in the service
 * against the stored item); photo is replace-only, never clearable.
 * Unknown keys (including `origin`, which does not exist in this feature)
 * are stripped by Zod and never stored.
 */
export const newsUpdateSchema = z
  .object({
    title: titleSchema.optional(),
    summary: summarySchema.optional(),
    body: bodySchema.optional(),
    date: newsDateSchema('تاريخ الخبر غير صالح').optional(),
    photo: photoSchema.optional(),
    sourceUrl: z.union([z.null(), sourceUrlValueSchema]).optional(),
    isExcerpt: z.boolean({ error: 'قيمة المقتطف غير صالحة' }).optional(),
  })
  .refine((payload) => Object.values(payload).some((value) => value !== undefined), {
    message: 'يجب إرسال حقل واحد على الأقل للتحديث',
  })
  .superRefine((payload, context) => {
    if (
      payload.isExcerpt === true &&
      payload.sourceUrl !== undefined &&
      !(payload.sourceUrl ?? '').trim()
    ) {
      context.addIssue({
        code: 'custom',
        path: ['sourceUrl'],
        message: 'رابط المصدر مطلوب عند نشر مقتطف من الخبر',
      });
    }
  });

/** Decoded cursor: the (date, createdAt, _id) triple of the last returned item. */
export interface NewsCursor {
  d: string;
  c: string;
  i: string;
}

export function encodeNewsCursor(cursor: NewsCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeNewsCursor(raw: string): NewsCursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const { d, c, i } = parsed as Record<string, unknown>;
    if (typeof d !== 'string' || typeof c !== 'string' || typeof i !== 'string') {
      return null;
    }
    if (Number.isNaN(new Date(d).getTime()) || Number.isNaN(new Date(c).getTime())) {
      return null;
    }
    if (!OBJECT_ID_PATTERN.test(i)) {
      return null;
    }
    return { d, c, i };
  } catch {
    return null;
  }
}

export const newsListQuerySchema = z
  .object({
    limit: z.string({ error: 'حد النتائج غير صالح' }).optional(),
    cursor: z.string({ error: 'مؤشر التصفح غير صالح' }).optional(),
  })
  .transform((query, context) => {
    let limit = NEWS_LIST_MAX_LIMIT;
    if (query.limit !== undefined && query.limit.trim() !== '') {
      const parsed = Number(query.limit);
      if (!Number.isFinite(parsed)) {
        context.addIssue({
          code: 'custom',
          path: ['limit'],
          message: 'حد النتائج غير صالح',
        });
        return z.NEVER;
      }
      limit = Math.min(Math.max(Math.trunc(parsed), 1), NEWS_LIST_MAX_LIMIT);
    }
    let cursor: NewsCursor | undefined;
    if (query.cursor !== undefined && query.cursor !== '') {
      const decoded = decodeNewsCursor(query.cursor);
      if (!decoded) {
        context.addIssue({
          code: 'custom',
          path: ['cursor'],
          message: 'مؤشر التصفح غير صالح',
        });
        return z.NEVER;
      }
      cursor = decoded;
    }
    return { limit, cursor };
  });

export const sourceExistsQuerySchema = z.object({
  url: z
    .string({ error: 'رابط المصدر مطلوب' })
    .trim()
    .min(1, 'رابط المصدر مطلوب')
    .max(NEWS_URL_MAX_LENGTH, 'رابط المصدر أطول من الحد المسموح به'),
  excludeId: z
    .string({ error: 'معرف الخبر المستبعد غير صالح' })
    .optional()
    .refine((value) => value === undefined || OBJECT_ID_PATTERN.test(value), {
      message: 'معرف الخبر المستبعد غير صالح',
    }),
});

export const fetchPreviewSchema = z.object({
  url: z
    .string({ error: 'رابط المنشور مطلوب' })
    .trim()
    .min(1, 'رابط المنشور مطلوب')
    .max(NEWS_URL_MAX_LENGTH, 'رابط المنشور أطول من الحد المسموح به'),
});

export type NewsCreateInput = z.infer<typeof newsCreateSchema>;
export type NewsUpdateInput = z.infer<typeof newsUpdateSchema>;
export type NewsListQueryInput = z.infer<typeof newsListQuerySchema>;
export type SourceExistsQueryInput = z.infer<typeof sourceExistsQuerySchema>;
export type FetchPreviewInput = z.infer<typeof fetchPreviewSchema>;
