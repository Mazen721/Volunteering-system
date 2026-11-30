import { Link } from 'react-router-dom';
import { Newspaper, Settings2, XCircle } from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { NewsCard } from '../components/news/NewsCard';
import { AR } from '../constants/ar';
import { useAuth } from '../context/authContext';
import { useNewsList } from '../hooks/useNews';

function NewsCardSkeleton() {
  return (
    <div className="glass-card overflow-hidden rounded-3xl" aria-hidden="true">
      <div className="aspect-[16/10] w-full animate-pulse bg-slate-200" />
      <div className="space-y-3 p-5">
        <div className="h-4 w-24 animate-pulse rounded-full bg-slate-200" />
        <div className="h-5 w-3/4 animate-pulse rounded bg-slate-200" />
        <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
        <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
      </div>
    </div>
  );
}

/**
 * The «الأخبار» listing: every published item newest first as a card grid,
 * with cursor load-more (one page per «تحميل المزيد» activation, FR-001),
 * an Arabic empty state, and a DISTINCT error state with retry (FR-005) —
 * a load failure never renders the empty state. Admins additionally see
 * the «إدارة الأخبار» entry (research §7).
 */
export function NewsListPage() {
  const { user } = useAuth();
  const { items, total, nextCursor, loading, loadingMore, error, loadMore, retry } = useNewsList();
  const isAdmin = user?.role === 'admin';

  return (
    <div className="min-h-screen pb-16">
      <Navbar />
      <main className="mx-auto max-w-7xl space-y-6 px-4 pt-8 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-xl font-black text-slate-800 sm:text-2xl">
              <Newspaper className="h-6 w-6 text-mnu-500" />
              {AR.news.title}
            </h1>
            <p className="text-xs text-slate-600 sm:text-sm">{AR.news.subtitle}</p>
          </div>
          {isAdmin && (
            <Link
              to="/news/manage"
              className="inline-flex items-center gap-2 rounded-xl bg-mnu-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-mnu-600 active:scale-95"
            >
              <Settings2 className="h-4 w-4" />
              {AR.news.manage}
            </Link>
          )}
        </header>

        {loading && (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <NewsCardSkeleton key={index} />
            ))}
          </div>
        )}

        {!loading && error && items.length === 0 && (
          <div role="alert" className="glass-card space-y-3 rounded-3xl p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-rose-600">
              <XCircle className="h-5 w-5" />
              {AR.news.loadError}
            </div>
            <button
              type="button"
              onClick={retry}
              className="cursor-pointer rounded-xl bg-mnu-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-mnu-600"
            >
              {AR.common.retry}
            </button>
          </div>
        )}

        {!loading && !error && total === 0 && (
          <div className="glass-card flex flex-col items-center gap-3 rounded-3xl p-10 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-mnu-50 text-mnu-500">
              <Newspaper className="h-8 w-8" />
            </span>
            <h2 className="text-base font-black text-slate-800">{AR.news.emptyTitle}</h2>
            <p className="max-w-md text-xs leading-relaxed text-slate-600">{AR.news.emptyText}</p>
          </div>
        )}

        {!loading && items.length > 0 && (
          <>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <NewsCard key={item._id} item={item} />
              ))}
            </div>
            {error && (
              <p role="alert" className="text-center text-xs font-bold text-rose-600">
                {AR.news.loadError}
              </p>
            )}
            {nextCursor ? (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="cursor-pointer rounded-2xl border-2 border-mnu-500 bg-white px-6 py-3 text-sm font-black text-mnu-600 transition hover:bg-mnu-50 disabled:cursor-wait disabled:opacity-60"
                >
                  {loadingMore ? AR.news.loadingMore : AR.news.loadMore}
                </button>
              </div>
            ) : (
              <p className="pt-2 text-center text-xs font-bold text-slate-400">
                {AR.news.endOfList}
              </p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
