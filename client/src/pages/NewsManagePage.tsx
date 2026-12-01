import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Newspaper, Pencil, Plus, Trash2, XCircle } from 'lucide-react';
import { deleteNewsItem } from '../api/news';
import { resolveApiUrl } from '../api/client';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Navbar } from '../components/Navbar';
import { AR } from '../constants/ar';
import { useToast } from '../context/toastContext';
import { useNewsList } from '../hooks/useNews';
import type { NewsListItemDTO } from '../types';
import { formatDateAr } from '../utils/format';

function ManageRowThumbnail({ item }: { item: NewsListItemDTO }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div
        aria-hidden="true"
        className="flex h-14 w-20 shrink-0 items-center justify-center rounded-xl bg-mnu-700"
      >
        <Newspaper className="h-6 w-6 text-white/40" />
      </div>
    );
  }
  return (
    <img
      src={resolveApiUrl(item.photoThumbSrc)}
      alt={item.title}
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-14 w-20 shrink-0 rounded-xl border border-slate-100 object-cover"
    />
  );
}

interface ManageRowProps {
  item: NewsListItemDTO;
  busy: boolean;
  onDeleteRequest: (item: NewsListItemDTO) => void;
}

function ManageRow({ item, busy, onDeleteRequest }: ManageRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-100 bg-white/60 p-3">
      <ManageRowThumbnail item={item} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate text-sm font-black text-slate-800">{item.title}</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold text-slate-500">{formatDateAr(item.date)}</span>
          {item.isExcerpt && (
            <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 border border-amber-200">
              {AR.news.excerptBadge}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <Link
          to={`/news/${encodeURIComponent(item._id)}/edit`}
          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition hover:bg-slate-600 hover:text-white"
        >
          <Pencil className="h-3.5 w-3.5" />
          <span>{AR.common.edit}</span>
        </Link>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDeleteRequest(item)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 transition hover:bg-rose-600 hover:text-white disabled:opacity-60"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{AR.common.delete}</span>
        </button>
      </div>
    </div>
  );
}

/**
 * Admin news management (T054): rows with a blob-loaded thumbnail, title,
 * ar-EG date, excerpt badge and edit/delete actions; pages load ONE at a
 * time via «تحميل المزيد» cursor paging until nextCursor is null; delete
 * asks for confirmation and then removes the row from local state. No
 * search in v1.
 */
export function NewsManagePage() {
  const { showToast } = useToast();
  const { items, total, nextCursor, loading, loadingMore, error, loadMore, retry, removeItem } =
    useNewsList();
  const [deleteTarget, setDeleteTarget] = useState<NewsListItemDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function handleDeleteConfirmed() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteNewsItem(deleteTarget._id);
      removeItem(deleteTarget._id);
      setDeleteTarget(null);
      showToast({ type: 'success', message: AR.news.deletedToast });
    } catch {
      showToast({ type: 'error', message: AR.news.loadError });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-h-screen pb-16">
      <Navbar />
      <main className="mx-auto max-w-5xl space-y-6 px-4 pt-8 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-xl font-black text-slate-800 sm:text-2xl">
              <Newspaper className="h-6 w-6 text-mnu-500" />
              {AR.news.manage}
            </h1>
            <p className="text-xs text-slate-600 sm:text-sm">{AR.news.subtitle}</p>
          </div>
          <Link
            to="/news/new"
            className="inline-flex items-center gap-2 rounded-xl bg-mnu-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-mnu-600 active:scale-95"
          >
            <Plus className="h-4 w-4" />
            {AR.news.addNews}
          </Link>
        </header>

        {loading && <p className="text-sm font-bold text-mnu-600">{AR.common.loading}</p>}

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
            <h2 className="text-base font-black text-slate-800">{AR.news.emptyTitle}</h2>
            <p className="max-w-md text-xs leading-relaxed text-slate-600">{AR.news.emptyText}</p>
          </div>
        )}

        {!loading && items.length > 0 && (
          <>
            <div className="space-y-3">
              {items.map((item) => (
                <ManageRow
                  key={item._id}
                  item={item}
                  busy={deleting && deleteTarget?._id === item._id}
                  onDeleteRequest={setDeleteTarget}
                />
              ))}
            </div>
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

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        title={AR.news.deleteConfirmTitle}
        message={AR.news.deleteConfirmText}
        loading={deleting}
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
