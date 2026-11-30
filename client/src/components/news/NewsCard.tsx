import { Link } from 'react-router-dom';
import { ArrowLeft, CalendarDays, Newspaper, Sparkles } from 'lucide-react';
import { AR } from '../../constants/ar';
import { useNewsPhoto } from '../../hooks/useNews';
import type { NewsListItemDTO } from '../../types';
import { formatDateAr } from '../../utils/format';

interface NewsCardProps {
  item: NewsListItemDTO;
  /** Compact variant (home block): photo, date and title only, no marker. */
  variant?: 'full' | 'compact';
  /** The home block never shows the «أحدث خبر» marker (FR-002). */
  showNewestBadge?: boolean;
}

/**
 * News summary card: the WHOLE card is the link to the detail page (FR-001).
 * The photo loads through the authenticated blob mechanism (useNewsPhoto) —
 * never as a bare <img src={photoUrl}> — at a fixed 16/10 aspect (FR-019),
 * with the item's title as its alt text and the date as real ar-EG text.
 * All text renders as plain text only (FR-024).
 */
export function NewsCard({ item, variant = 'full', showNewestBadge = true }: NewsCardProps) {
  const objectUrl = useNewsPhoto(item.photoUrl);
  const compact = variant === 'compact';

  return (
    <Link
      to={`/news/${item._id}`}
      className="glass-card group flex flex-col overflow-hidden rounded-3xl transition hover:shadow-lg"
    >
      <div className="relative shrink-0">
        {objectUrl ? (
          <img
            src={objectUrl}
            alt={item.title}
            loading="lazy"
            className="aspect-[16/10] w-full object-cover"
          />
        ) : (
          <div
            aria-hidden="true"
            className="flex aspect-[16/10] w-full items-center justify-center bg-mnu-700"
          >
            <Newspaper className="h-10 w-10 text-white/40" />
          </div>
        )}
        {showNewestBadge && item.isNewest && (
          <span className="absolute top-3 inset-inline-start-3 inline-flex items-center gap-1.5 rounded-full bg-mnu-gold px-3 py-1.5 text-[11px] font-black text-[#231a00] shadow">
            <Sparkles className="h-3.5 w-3.5" />
            {AR.news.newestBadge}
          </span>
        )}
      </div>
      <div className={`flex flex-1 flex-col gap-2.5 ${compact ? 'p-4' : 'p-5'}`}>
        <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-mnu-50 px-2.5 py-1 text-[11px] font-bold text-mnu-600">
          <CalendarDays className="h-3.5 w-3.5" />
          {formatDateAr(item.date)}
        </span>
        <h3
          className={`font-black text-slate-800 transition group-hover:text-mnu-600 ${
            compact ? 'text-sm line-clamp-2' : 'text-base line-clamp-2'
          }`}
        >
          {item.title}
        </h3>
        {!compact && (
          <>
            <p className="line-clamp-3 text-xs leading-relaxed text-slate-600">{item.summary}</p>
            <span className="mt-auto inline-flex items-center gap-1.5 pt-1 text-xs font-black text-mnu-600">
              {AR.news.readMore}
              <ArrowLeft className="h-3.5 w-3.5" />
            </span>
          </>
        )}
      </div>
    </Link>
  );
}
