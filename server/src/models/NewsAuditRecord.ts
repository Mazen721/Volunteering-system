import mongoose from 'mongoose';

export type NewsAuditAction = 'create' | 'update' | 'delete' | 'fetch_preview';

export type NewsAuditResult =
  'success' | 'validation_error' | 'forbidden' | 'not_found' | 'fetch_failed';

export interface NewsAuditActor {
  userId: mongoose.Types.ObjectId;
  role: string;
}

export interface NewsAuditRecordDoc {
  actor: NewsAuditActor;
  action: NewsAuditAction;
  itemId: mongoose.Types.ObjectId | null;
  sourceKey: string | null;
  timestamp: Date;
  result: NewsAuditResult;
  changedFields: string[];
}

export interface NewsAuditRecordLean extends NewsAuditRecordDoc {
  _id: mongoose.Types.ObjectId;
}

const newsAuditActorSchema = new mongoose.Schema<NewsAuditActor>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'معرف المستخدم مطلوب'],
    },
    role: {
      type: String,
      required: [true, 'دور المستخدم مطلوب'],
    },
  },
  { _id: false }
);

/**
 * Immutable audit trail for news management (data-model §2.2, research §9).
 * Records are only ever inserted — no update/delete path is exposed — and
 * `changedFields` carries field NAMES only, never photo data.
 */
const newsAuditRecordSchema = new mongoose.Schema<NewsAuditRecordDoc>(
  {
    actor: {
      type: newsAuditActorSchema,
      required: [true, 'بيانات الفاعل مطلوبة'],
    },
    action: {
      type: String,
      enum: {
        values: ['create', 'update', 'delete', 'fetch_preview'],
        message: 'إجراء التدقيق غير صالح',
      },
      required: [true, 'إجراء التدقيق مطلوب'],
    },
    itemId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'NewsItem',
      default: null,
    },
    sourceKey: {
      type: String,
      default: null,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
    result: {
      type: String,
      enum: {
        values: ['success', 'validation_error', 'forbidden', 'not_found', 'fetch_failed'],
        message: 'نتيجة التدقيق غير صالحة',
      },
      required: [true, 'نتيجة التدقيق مطلوبة'],
    },
    changedFields: {
      type: [String],
      default: [],
    },
  },
  { timestamps: false }
);

export const NewsAuditRecord = mongoose.model<NewsAuditRecordDoc>(
  'NewsAuditRecord',
  newsAuditRecordSchema
);
