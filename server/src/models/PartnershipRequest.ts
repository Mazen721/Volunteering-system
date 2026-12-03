import mongoose from 'mongoose';
import type {
  PartnershipOrgType,
  PartnershipRequestStatus,
  PartnershipSupportType,
} from '../constants/enums.js';
import {
  PARTNERSHIP_ORG_TYPES,
  PARTNERSHIP_REQUEST_STATUSES,
  PARTNERSHIP_SUPPORT_TYPES,
} from '../constants/enums.js';

export interface PartnershipRequestDoc {
  orgName: string;
  orgType: PartnershipOrgType;
  contactName: string;
  phone: string;
  email: string;
  activityTitle: string;
  activityDescription: string;
  location: string;
  proposedDate: Date;
  volunteersNeeded: number | null;
  supportTypes: PartnershipSupportType[];
  notes: string;
  status: PartnershipRequestStatus;
  /** Admin-only working notes; never exposed by the public submission route. */
  internalNotes: string;
  convertedOpportunityId: mongoose.Types.ObjectId | null;
}

export interface PartnershipRequestLean extends PartnershipRequestDoc {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const partnershipRequestSchema = new mongoose.Schema<PartnershipRequestDoc>(
  {
    orgName: {
      type: String,
      required: [true, 'اسم الجهة مطلوب'],
      trim: true,
      minlength: [2, 'اسم الجهة يجب أن لا يقل عن حرفين'],
    },
    orgType: {
      type: String,
      enum: {
        values: [...PARTNERSHIP_ORG_TYPES],
        message: 'نوع الجهة غير صالح',
      },
      required: [true, 'نوع الجهة مطلوب'],
    },
    contactName: {
      type: String,
      required: [true, 'اسم المسؤول مطلوب'],
      trim: true,
      minlength: [2, 'اسم المسؤول يجب أن لا يقل عن حرفين'],
    },
    phone: {
      type: String,
      required: [true, 'رقم الموبايل مطلوب'],
      trim: true,
    },
    email: {
      type: String,
      default: '',
      trim: true,
      lowercase: true,
    },
    activityTitle: {
      type: String,
      required: [true, 'عنوان النشاط التطوعي مطلوب'],
      trim: true,
      minlength: [3, 'عنوان النشاط يجب أن لا يقل عن 3 أحرف'],
    },
    activityDescription: {
      type: String,
      required: [true, 'وصف النشاط مطلوب'],
      trim: true,
    },
    location: {
      type: String,
      required: [true, 'مكان النشاط مطلوب'],
      trim: true,
    },
    proposedDate: {
      type: Date,
      required: [true, 'التاريخ المقترح مطلوب'],
    },
    volunteersNeeded: {
      type: Number,
      default: null,
      validate: {
        validator: (value: number | null) =>
          value === null || (Number.isInteger(value) && value > 0),
        message: 'عدد المتطوعين المطلوب يجب أن يكون عدداً صحيحاً أكبر من صفر',
      },
    },
    supportTypes: {
      type: [
        {
          type: String,
          enum: {
            values: [...PARTNERSHIP_SUPPORT_TYPES],
            message: 'نوع الدعم المطلوب غير صالح',
          },
        },
      ],
      required: [true, 'يجب اختيار نوع دعم واحد على الأقل'],
      validate: {
        validator: (values: PartnershipSupportType[]) =>
          Array.isArray(values) && values.length > 0,
        message: 'يجب اختيار نوع دعم واحد على الأقل',
      },
    },
    notes: {
      type: String,
      default: '',
      trim: true,
    },
    status: {
      type: String,
      enum: {
        values: [...PARTNERSHIP_REQUEST_STATUSES],
        message: 'حالة الطلب غير صالحة',
      },
      default: 'new',
      index: true,
    },
    internalNotes: {
      type: String,
      default: '',
      trim: true,
    },
    convertedOpportunityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Opportunity',
      default: null,
    },
  },
  { timestamps: true }
);

partnershipRequestSchema.index({ status: 1, createdAt: -1 });
// Demo-seed upserts key on the organisation + activity pair.
partnershipRequestSchema.index({ orgName: 1, activityTitle: 1 });

export const PartnershipRequest = mongoose.model<PartnershipRequestDoc>(
  'PartnershipRequest',
  partnershipRequestSchema
);
