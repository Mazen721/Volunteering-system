import { Link } from 'react-router-dom';
import { ArrowLeft, Newspaper } from 'lucide-react';
import { AR } from '../../constants/ar';
import { useNewsList } from '../../hooks/useNews';
import { NewsCard } from '../news/NewsCard';

const HOME_NEWS_LIMIT = 3;

function HomeNewsSkeleton() {
  return (
    <section aria-hidden="true" className="space-y-3">
      <div className="h-6 w-36 animate-pulse rounded bg-slate-200" />
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="glass-card overflow-hidden rounded-3xl">
            <div className="aspect-[16/10] w-full animate-pulse bg-slate-200" />
            <div className="space-y-3 p-4">
              <div className="h-4 w-24 animate-pulse rounded-full bg-slate-200" />
              <div className="h-5 w-3/4 animate-pulse rounded bg-slate-200" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * The student-home «أحدث الأخبار» block (FR-020, Clarify Q3-A): the latest 3
 * items as compact cards (no «أحدث خبر» marker) under a header with a
 * «كل الأخبار» link, appended after the work sections. Fail-soft by design:
 * an empty list or a failed request renders NOTHING, and while loading a
 * reserved-height skeleton keeps the home layout from jumping — the home
 * page must never break because of news.
 */
export function HomeNewsBlock() {
  const { items, loading, error } = useNewsList(HOME_NEWS_LIMIT);

  if (loading) return <HomeNewsSkeleton />;
  if (error || items.length === 0) return null;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-black text-slate-800">
          <Newspaper className="h-5 w-5 text-mnu-500" />
          {AR.news.homeBlockTitle}
        </h2>
        <Link
          to="/news"
          className="inline-flex items-center gap-1.5 text-[11px] font-bold text-mnu-600 hover:text-mnu-700"
        >
          {AR.news.viewAll}
          <ArrowLeft className="h-3.5 w-3.5" />
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {items.slice(0, HOME_NEWS_LIMIT).map((item) => (
          <NewsCard key={item._id} item={item} variant="compact" showNewestBadge={false} />
        ))}
      </div>
    </section>
  );
}
