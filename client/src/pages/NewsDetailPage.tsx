import { useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CalendarDays, ExternalLink, Info, Newspaper, XCircle } from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { AR } from '../constants/ar';
import { resolveApiUrl } from '../api/client';
import { useNewsDetail } from '../hooks/useNews';
import { formatDateAr } from '../utils/format';

/** «المصدر» label: the Facebook wording only for facebook.com hosts (FR-003). */
function sourceLabel(sourceUrl: string): string {
  try {
    const host = new URL(sourceUrl).hostname.toLowerCase();
    return host === 'facebook.com' || host.endsWith('.facebook.com')
      ? AR.news.sourceFacebook
      : AR.news.sourceGeneric;
  } catch {
    return AR.news.sourceGeneric;
  }
}

function DetailPhoto({ photoSrc, title }: { photoSrc: string; title: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="relative overflow-hidden bg-mnu-700">
      {/* Brand placeholder reserves the frame until the photo paints. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center bg-mnu-700"
      >
        <Newspaper className="h-12 w-12 text-white/40" />
      </div>
      <img
        src={resolveApiUrl(photoSrc)}
        alt={title}
        onLoad={() => setLoaded(true)}
        className={`relative h-56 w-full object-cover sm:h-80 sm:max-h-96 motion-safe:transition-opacity motion-safe:duration-300 ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}

/**
 * News detail page: full-width photo (native <img> on the signed render
 * URL, capped height), ar-EG
 * date, title, the excerpt notice pinned directly under the header block and
 * before the body (FR-016), the body as PLAIN TEXT with line breaks preserved
 * and over-long unbroken strings broken (FR-019/FR-024 — never HTML), the
 * «المصدر» line when a source is recorded, and a history-aware «كل الأخبار»
 * back affordance (FR-023). 404 shows the Arabic not-found state; any other
 * failure shows a distinct error state with retry (FR-005).
 */
export function NewsDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { item, status, retry } = useNewsDetail(id);

  // History-aware back (mirrors OpportunityDetailsPage): return to wherever
  // the reader came from inside the app; only a direct landing falls back
  // to the listing instead of leaving the app.
  function handleBack() {
    if (location.key !== 'default') {
      navigate(-1);
    } else {
      navigate('/news');
    }
  }

  return (
    <div className="min-h-screen pb-16">
      <Navbar />
      <main className="mx-auto max-w-4xl space-y-6 px-4 pt-8 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex cursor-pointer items-center gap-2 text-sm font-black text-mnu-600 transition hover:text-mnu-700"
        >
          <ArrowRight className="h-4 w-4" />
          {AR.news.backToList}
        </button>

        {status === 'loading' && (
          <div className="glass-card overflow-hidden rounded-3xl" aria-hidden="true">
            <div className="h-56 w-full animate-pulse bg-slate-200 sm:h-80" />
            <div className="space-y-3 p-6">
              <div className="h-4 w-28 animate-pulse rounded-full bg-slate-200" />
              <div className="h-7 w-2/3 animate-pulse rounded bg-slate-200" />
              <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-slate-100" />
            </div>
          </div>
        )}

        {status === 'not-found' && (
          <div className="glass-card flex flex-col items-center gap-3 rounded-3xl p-10 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-mnu-50 text-mnu-500">
              <Newspaper className="h-8 w-8" />
            </span>
            <h1 className="text-base font-black text-slate-800">{AR.news.notFoundTitle}</h1>
            <p className="max-w-md text-xs leading-relaxed text-slate-600">
              {AR.news.notFoundText}
            </p>
          </div>
        )}

        {status === 'error' && (
          <div role="alert" className="glass-card space-y-3 rounded-3xl p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-rose-600">
              <XCircle className="h-5 w-5" />
              {AR.news.detailLoadError}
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

        {status === 'success' && item && (
          <article className="glass-card overflow-hidden rounded-3xl">
            <DetailPhoto photoSrc={item.photoSrc} title={item.title} />
            <div className="space-y-4 p-6 sm:p-8">
              <header className="space-y-3">
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-mnu-50 px-3 py-1.5 text-xs font-bold text-mnu-600">
                  <CalendarDays className="h-4 w-4" />
                  {formatDateAr(item.date)}
                </span>
                <h1 className="text-xl font-black leading-relaxed text-slate-800 sm:text-2xl">
                  {item.title}
                </h1>
              </header>

              {item.isExcerpt && (
                <div
                  role="note"
                  className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-800"
                >
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="text-xs font-bold leading-relaxed">{AR.news.excerptNotice}</p>
                </div>
              )}

              <p className="whitespace-pre-line text-sm leading-loose text-slate-700 [overflow-wrap:anywhere]">
                {item.body}
              </p>

              {item.sourceUrl && (
                <div className="border-t border-slate-100 pt-4">
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-black text-mnu-600 transition hover:text-mnu-700"
                  >
                    <ExternalLink className="h-4 w-4" />
                    {sourceLabel(item.sourceUrl)}
                  </a>
                </div>
              )}
            </div>
          </article>
        )}
      </main>
    </div>
  );
}
