import mongoose from 'mongoose';

export type ProfilePhotoAuditAction =
  'set_photo' | 'remove_photo' | 'moderate_remove_photo' | 'photo_read_bulk_alert';

export type ProfilePhotoAuditResult =
  | 'success'
  | 'validation_error'
  | 'forbidden'
  | 'not_found'
  | 'version_conflict'
  | 'rate_limited';

export interface ProfilePhotoAuditActor {
  userId: mongoose.Types.ObjectId;
  role: string;
}

export interface ProfilePhotoAuditRecordDoc {
  actor: ProfilePhotoAuditActor;
  action: ProfilePhotoAuditAction;
  targetUserId: mongoose.Types.ObjectId;
  result: ProfilePhotoAuditResult;
  removedPhotoHash: string | null;
  reason: string | null;
}

export interface ProfilePhotoAuditRecordLean extends ProfilePhotoAuditRecordDoc {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const profilePhotoAuditActorSchema = new mongoose.Schema<ProfilePhotoAuditActor>(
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
 * Immutable audit trail for profile photos (003, data-model §2, research §10),
 * mirroring NewsAuditRecord. Records are only ever inserted — no update/delete
 * path is exposed — and no record ever carries photo bytes or names: ids,
 * enums, the removed photo's SHA-256 hash, and the optional moderation reason.
 */
const profilePhotoAuditRecordSchema = new mongoose.Schema<ProfilePhotoAuditRecordDoc>(
  {
    actor: {
      type: profilePhotoAuditActorSchema,
      required: [true, 'بيانات الفاعل مطلوبة'],
    },
    action: {
      type: String,
      enum: {
        values: ['set_photo', 'remove_photo', 'moderate_remove_photo', 'photo_read_bulk_alert'],
        message: 'إجراء التدقيق غير صالح',
      },
      required: [true, 'إجراء التدقيق مطلوب'],
      index: true,
    },
    targetUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'معرف المستخدم المستهدف مطلوب'],
      index: true,
    },
    result: {
      type: String,
      enum: {
        values: [
          'success',
          'validation_error',
          'forbidden',
          'not_found',
          'version_conflict',
          'rate_limited',
        ],
        message: 'نتيجة التدقيق غير صالحة',
      },
      required: [true, 'نتيجة التدقيق مطلوبة'],
    },
    removedPhotoHash: {
      type: String,
      default: null,
    },
    reason: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

export const ProfilePhotoAuditRecord = mongoose.model<ProfilePhotoAuditRecordDoc>(
  'ProfilePhotoAuditRecord',
  profilePhotoAuditRecordSchema
);
