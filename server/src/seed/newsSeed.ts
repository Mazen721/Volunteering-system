import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { loadEnv } from '../config/env.js';
import { connectDatabase } from '../config/db.js';
import { NEWS_PHOTO_MAX_LENGTH } from '../constants/enums.js';
import { NewsItem } from '../models/NewsItem.js';
import { User } from '../models/User.js';
import {
  computeNewsPhotoHash,
  computeSourceKey,
  processNewsPhoto,
} from '../services/news.service.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.join(CURRENT_DIR, 'assets', 'news');

export interface NewsSeedEntry {
  file: string;
  title: string;
  summary: string;
  body: string;
  /** Calendar date (YYYY-MM-DD), stored at 12:00 UTC like every news date. */
  date: string;
  /** The FR-017 source URL, stored exactly as supplied (SC-006). */
  sourceUrl: string;
}

/**
 * The five launch posts (spec FR-017), in FR-017 order. The URL ↔ photo ↔
 * date pairing was verified in T063 (share-link resolution to the canonical
 * posts + visual inspection of the harvested photos; research §2 table as
 * corrected). Bodies combine the reachable post text with a composed facts
 * paragraph (M24); every item is published as an excerpt (isExcerpt: true).
 */
export const NEWS_SEED_ENTRIES: readonly NewsSeedEntry[] = [
  {
    file: 'news1.jpg',
    title: 'قافلة طبية شاملة وفحوصات مجانية بجامعة المنصورة الأهلية',
    summary:
      'نظمت جامعة المنصورة الأهلية قافلة طبية شاملة قدمت الكشف والفحوصات المجانية لنحو 250 مستفيداً، بالتعاون مع مؤسسة الدكتور جمال شيحة ومستشفى الكبد المصري بشربين.',
    body: 'استضافت جامعة المنصورة الأهلية قافلة طبية شاملة قدمت خدمات الكشف والفحص المجاني للمجتمع المحيط بالجامعة، في إطار دور الجامعة المجتمعي وحرصها على خدمة أهالي المنطقة.\n\nأقيمت القافلة بالتعاون مع مؤسسة الدكتور جمال شيحة ومستشفى الكبد المصري بشربين، واستفاد منها نحو 250 مواطناً. وشملت خدماتها الكشف في تخصصات الجلدية والتغذية العلاجية، وإجراء أشعة السونار على البطن والكبد، وتحاليل صورة الدم الكاملة (CBC) وتحاليل الفيروسات وعدداً من التحاليل المخبرية، مع صرف التوصيات الطبية اللازمة لكل حالة.',
    date: '2026-11-15',
    sourceUrl: 'https://www.facebook.com/share/p/1JSGmP8dew/',
  },
  {
    file: 'news2.jpg',
    title: 'معرض «أيادي مصر» للمنتجات التراثية والحرفية بالجامعة',
    summary:
      'استضافت الجامعة معرض «أيادي مصر» للمنتجات التراثية والحرفية على مدار يومين، بمشاركة حرفيين عرضوا منتجات يدوية متنوعة دعماً للتمكين الاقتصادي لأصحاب الحرف.',
    body: 'استضافت جامعة المنصورة الأهلية معرض «أيادي مصر» للمنتجات التراثية والحرفية، الذي أقيم داخل الحرم الجامعي على مدار يومي 25 و26 أكتوبر 2026، وسط إقبال من الطلاب وأعضاء هيئة التدريس والعاملين.\n\nضم المعرض منتجات يدوية متنوعة من الصناديق الخشبية والفخار والمنسوجات والمجوهرات والمنتجات الجلدية وأعمال الكروشيه، ويهدف إلى دعم الحرفيين وأصحاب المشروعات الصغيرة وتمكينهم اقتصادياً من خلال فتح منافذ جديدة لعرض منتجاتهم التراثية والحرفية وتسويقها.',
    date: '2026-10-25',
    sourceUrl: 'https://www.facebook.com/share/1A1bE8R9BR/',
  },
  {
    file: 'news3.jpg',
    title: 'فعاليات اليوم العالمي للقلب بجامعة المنصورة الأهلية',
    summary:
      'أحيت الجامعة اليوم العالمي للقلب بفعاليات توعوية وفحوصات مجانية تحت شعار «نبضة واحدة من أجل مجتمع صحي»، تضمنت قياسات للضغط والسكر ومؤشر كتلة الجسم وأنشطة رياضية.',
    body: 'نظمت جامعة المنصورة الأهلية فعاليات الاحتفال باليوم العالمي للقلب تحت شعار «نبضة واحدة من أجل مجتمع صحي» (One Beat for a Healthy Community)، بالتعاون مع الجمعية المصرية لصحة القلب (EAHA) وسبورتيفيا، بهدف نشر الوعي بصحة القلب والوقاية من أمراضه.\n\nبدأت الفعاليات بافتتاح رسمي، وتضمنت قياسات مجانية لضغط الدم ونسبة السكر في الدم ومؤشر كتلة الجسم (BMI) للمشاركين، إلى جانب أنشطة رياضية شملت تمارين إحماء وجولة جري داخل الحرم الجامعي، تشجيعاً على تبني نمط حياة صحي.',
    date: '2026-10-05',
    sourceUrl: 'https://www.facebook.com/share/152BGEFJhse/',
  },
  {
    file: 'news4.jpg',
    title: 'فعاليات اليوم العالمي لمرض السكري بجامعة المنصورة الأهلية',
    summary:
      'نظمت الجامعة فعاليات توعوية بمناسبة اليوم العالمي لمرض السكري، شملت قياس سكر الدم ومحاضرة حول الإنسولين وأركاناً تثقيفية بمشاركة طلاب كليتي التمريض والصيدلة.',
    body: 'أحيت جامعة المنصورة الأهلية اليوم العالمي لمرض السكري بسلسلة من الفعاليات التوعوية الهادفة إلى التعريف بالمرض وطرق الوقاية منه وأهمية الكشف المبكر عنه.\n\nشملت الفعاليات ركناً توعوياً لطلاب كلية التمريض قدموا فيه الإرشادات الصحية للزوار، ومحاضرة مبسطة حول الإنسولين وكيفية التعامل معه، وقياساً فورياً لسكر الدم عن طريق وخز الإصبع، إلى جانب توزيع مطويات تثقيفية ومشاركة ركن كلية الصيدلة بأنشطة تعريفية بالأدوية والاستخدام الآمن لها.',
    date: '2026-11-14',
    sourceUrl: 'https://www.facebook.com/share/p/1AVcv5pfRD',
  },
  {
    file: 'news5.jpg',
    title: 'ملتقى «الاستخدام الآمن للتكنولوجيا والذكاء الاصطناعي»',
    summary:
      'استضافت الجامعة ملتقى «الاستخدام الآمن للتكنولوجيا والذكاء الاصطناعي» بمشاركة 320 طالباً من 10 مدارس بأربع محافظات، وبحضور رئيس الجامعة الأستاذ الدكتور محمد عبد العظيم.',
    body: 'استضافت جامعة المنصورة الأهلية ملتقى «الاستخدام الآمن للتكنولوجيا والذكاء الاصطناعي»، بحضور الأستاذ الدكتور محمد عبد العظيم رئيس الجامعة، وبمشاركة 320 طالباً وطالبة من 10 مدارس تمثل أربع محافظات.\n\nتناول الملتقى موضوعات توعوية حول الاستخدام الآمن للتكنولوجيا وتطبيقات الذكاء الاصطناعي في الحياة اليومية والتعليم، ومنها جلسة بعنوان «الذكاء الاصطناعي من حولنا» (Artificial Intelligence Around Us)، بهدف رفع وعي طلاب المدارس بالمخاطر والفرص التي تتيحها التقنيات الحديثة وكيفية التعامل الآمن معها.',
    date: '2026-11-19',
    sourceUrl: 'https://www.facebook.com/share/p/1A9ewi6Kun',
  },
];

export interface NewsSeedResult {
  inserted: number;
  skipped: number;
}

/**
 * Standalone, insert-only news seed (research §8). Matching is by the
 * canonical sourceKey: an existing item is left completely untouched (admin
 * edits survive a re-run), and a key matching multiple existing items fails
 * closed — the conflict is reported and nothing is changed.
 */
export async function seedNews(): Promise<NewsSeedResult> {
  const admin = await User.findOne({ role: 'admin' }).sort({ createdAt: 1 }).select('_id').lean();
  if (!admin) {
    throw new Error('News seed requires an existing admin user (run the demo seed first)');
  }

  // Fail closed before inserting anything if any canonical key is ambiguous.
  for (const entry of NEWS_SEED_ENTRIES) {
    const sourceKey = computeSourceKey(entry.sourceUrl);
    const matches = await NewsItem.countDocuments({ sourceKey });
    if (matches > 1) {
      throw new Error(
        `News seed aborted: sourceKey for ${entry.sourceUrl} matches ${matches} existing items`
      );
    }
  }

  let inserted = 0;
  let skipped = 0;
  for (const entry of NEWS_SEED_ENTRIES) {
    const sourceKey = computeSourceKey(entry.sourceUrl);
    const existing = await NewsItem.exists({ sourceKey });
    if (existing) {
      skipped += 1;
      continue;
    }
    const bytes = await readFile(path.join(ASSETS_DIR, entry.file));
    const photo = await processNewsPhoto(`data:image/jpeg;base64,${bytes.toString('base64')}`);
    if (photo.length > NEWS_PHOTO_MAX_LENGTH) {
      throw new Error(`News seed photo for ${entry.file} exceeds NEWS_PHOTO_MAX_LENGTH`);
    }
    await NewsItem.create({
      title: entry.title,
      summary: entry.summary,
      body: entry.body,
      photo,
      photoHash: computeNewsPhotoHash(photo),
      date: new Date(`${entry.date}T12:00:00.000Z`),
      sourceUrl: entry.sourceUrl,
      sourceKey,
      isExcerpt: true,
      createdBy: admin._id,
      updatedBy: admin._id,
    });
    inserted += 1;
  }
  return { inserted, skipped };
}

async function runCliNewsSeed(): Promise<void> {
  const env = loadEnv();
  await connectDatabase(env.mongoUri);
  try {
    const result = await seedNews();
    console.log(`News seed complete: ${result.inserted} inserted, ${result.skipped} skipped`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCliNewsSeed().catch((err: unknown) => {
    console.error('News seed failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
