import mongoose from 'mongoose';
import type {
  Faculty,
  InterestKey,
  UserRole,
  UserStatus,
  VolunteerCategory,
} from '../constants/enums.js';
import {
  CATEGORIES,
  FACULTIES,
  INTEREST_KEYS,
  PHOTO_STORED_MAX_LENGTH,
  USER_ROLES,
  USER_STATUSES,
} from '../constants/enums.js';

export interface RegistrationSnapshot {
  volunteerId: string;
  category: VolunteerCategory;
  faculty: Faculty;
  facultyMismatch: boolean;
}

export interface UserDoc {
  email: string;
  passwordHash: string;
  fullName: string;
  role: UserRole;
  faculty: Faculty | null;
  status: UserStatus;
  volunteer: mongoose.Types.ObjectId | null;
  registration: RegistrationSnapshot | null;
  interests: InterestKey[];
  approvedBy: mongoose.Types.ObjectId | null;
  approvedAt: Date | null;
  rejectionReason: string | null;
  lastLoginAt: Date | null;
  photo: string;
  hasPhoto: boolean;
  photoVersion: number;
  photoRemovedNoticeAt: Date | null;
  /** Session revocation counter (audit B2): bumped on password change/reset and on disable. */
  tokenVersion: number;
  /**
   * Absence discipline: absences recorded at opportunity completion. The
   * counter is cumulative for the life of the account and is NEVER reset —
   * lifting a suspension clears only the flag, so the very next recorded
   * absence re-suspends immediately.
   */
  absenceCount: number;
  /** True while the account is barred from applying to activities. */
  activitiesSuspended: boolean;
  activitiesSuspendedAt: Date | null;
  /** How many times this account has EVER been suspended (never reset). */
  suspensionsCount: number;
}

export interface UserLean extends UserDoc {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const registrationSchema = new mongoose.Schema<RegistrationSnapshot>(
  {
    volunteerId: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      enum: {
        values: [...CATEGORIES],
        message: 'فئة المتطوع غير صالحة',
      },
      required: true,
    },
    faculty: {
      type: String,
      enum: {
        values: [...FACULTIES],
        message: 'الكلية المختارة غير صالحة',
      },
      required: true,
    },
    facultyMismatch: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema<UserDoc>(
  {
    email: {
      type: String,
      required: [true, 'البريد الإلكتروني مطلوب'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: [true, 'كلمة المرور مطلوبة'],
    },
    fullName: {
      type: String,
      required: [true, 'الاسم الكامل مطلوب'],
      trim: true,
    },
    role: {
      type: String,
      enum: {
        values: [...USER_ROLES],
        message: 'نوع الحساب غير صالح',
      },
      required: [true, 'نوع الحساب مطلوب'],
    },
    faculty: {
      type: String,
      default: null,
      validate: {
        validator: (value: string | null) =>
          value === null || (FACULTIES as readonly string[]).includes(value),
        message: 'الكلية المختارة غير صالحة',
      },
    },
    status: {
      type: String,
      enum: {
        values: [...USER_STATUSES],
        message: 'حالة الحساب غير صالحة',
      },
      default: 'pending',
    },
    volunteer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Volunteer',
      default: null,
    },
    registration: {
      type: registrationSchema,
      default: null,
    },
    interests: {
      type: [
        {
          type: String,
          enum: {
            values: [...INTEREST_KEYS],
            message: 'مجال الاهتمام غير صالح',
          },
        },
      ],
      default: [],
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      default: null,
      trim: true,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    // Profile photo (003, data-model §1): the stored avatar is a
    // server-produced 256×256 JPEG data URL written ONLY by
    // profilePhoto.service.ts. select: false mirrors the passwordHash
    // discipline (C6) — the bytes load only at the two enumerated +photo
    // select sites; presence is read from the hasPhoto flag instead.
    photo: {
      type: String,
      default: '',
      select: false,
      maxlength: [PHOTO_STORED_MAX_LENGTH, 'الصورة الشخصية أكبر من الحد المسموح به'],
      validate: {
        validator: (value: string) =>
          value === '' || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value),
        message: 'الصورة الشخصية غير صالحة',
      },
    },
    hasPhoto: {
      type: Boolean,
      default: false,
    },
    photoVersion: {
      type: Number,
      default: 0,
    },
    photoRemovedNoticeAt: {
      type: Date,
      default: null,
    },
    // B2: issued JWTs carry this value as the `tv` claim; the auth
    // middleware rejects any token whose claim no longer matches, so a
    // password change/reset or an account disable revokes every existing
    // session immediately instead of at the 7-day token expiry.
    tokenVersion: {
      type: Number,
      default: 0,
    },
    absenceCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    activitiesSuspended: {
      type: Boolean,
      default: false,
    },
    activitiesSuspendedAt: {
      type: Date,
      default: null,
    },
    suspensionsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

// Partial unique indexes ignore null values so multiple pending/admin users can coexist.
userSchema.index(
  { volunteer: 1 },
  { unique: true, partialFilterExpression: { volunteer: { $type: 'objectId' } } }
);
userSchema.index(
  { 'registration.volunteerId': 1 },
  {
    unique: true,
    partialFilterExpression: {
      'registration.volunteerId': { $type: 'string' },
      status: { $in: ['pending', 'active', 'disabled'] },
    },
  }
);
userSchema.index({ role: 1, status: 1, faculty: 1 });

export const User = mongoose.model<UserDoc>('User', userSchema);
