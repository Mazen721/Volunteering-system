import mongoose from 'mongoose';

export interface NewsItemDoc {
  title: string;
  summary: string;
  body: string;
  photo: string;
  date: Date;
  sourceUrl: string;
  sourceKey: string;
  isExcerpt: boolean;
  createdBy: mongoose.Types.ObjectId;
  updatedBy: mongoose.Types.ObjectId;
}

export interface NewsItemLean extends NewsItemDoc {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

/** NewsItem shape without the photo bytes (list/detail DTO source rows). */
export type NewsItemLeanWithoutPhoto = Omit<NewsItemLean, 'photo'>;

const newsItemSchema = new mongoose.Schema<NewsItemDoc>(
  {
    title: {
      type: String,
      required: [true, 'عنوان الخبر مطلوب'],
      trim: true,
    },
    summary: {
      type: String,
      required: [true, 'ملخص الخبر مطلوب'],
      trim: true,
    },
    body: {
      type: String,
      required: [true, 'نص الخبر مطلوب'],
      trim: true,
    },
    photo: {
      type: String,
      required: [true, 'صورة الخبر مطلوبة'],
    },
    date: {
      type: Date,
      required: [true, 'تاريخ الخبر مطلوب'],
    },
    sourceUrl: {
      type: String,
      default: '',
      trim: true,
    },
    sourceKey: {
      type: String,
      default: '',
      trim: true,
    },
    isExcerpt: {
      type: Boolean,
      default: false,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'منشئ الخبر مطلوب'],
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'آخر محرر للخبر مطلوب'],
    },
  },
  { timestamps: true }
);

// Listing order (newest first) including the final _id tie-breaker.
newsItemSchema.index({ date: -1, createdAt: -1, _id: -1 });
// Canonical duplicate-source lookups and seed matching (non-unique: duplicates warn, never block).
newsItemSchema.index({ sourceKey: 1 });

export const NewsItem = mongoose.model<NewsItemDoc>('NewsItem', newsItemSchema);
