import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, Download, ImagePlus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { extractApiErrorMessage, resolveApiUrl } from '../api/client';
import {
  checkNewsSourceExists,
  createNewsItem,
  deleteNewsItem,
  fetchNewsPreview,
  updateNewsItem,
} from '../api/news';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Navbar } from '../components/Navbar';
import { AR } from '../constants/ar';
import type { NewsFetchWarningCode } from '../constants/enums';
import { useToast } from '../context/toastContext';
import { useNewsDetail } from '../hooks/useNews';
import type {
  NewsCreatePayload,
  NewsDetailDTO,
  NewsFetchWarning,
  NewsUpdatePayload,
} from '../types';
import { downscaleImageFileToDataUrl } from '../utils/imageFile';
import { toInputDateValue } from '../utils/format';

type WarningField = 'photo' | 'date' | 'title' | 'body';

function warningFieldFor(code: NewsFetchWarningCode): WarningField | null {
  if (code.startsWith('PHOTO_')) return 'photo';
  if (code === 'DATE_MISSING') return 'date';
  if (code.startsWith('TITLE_')) return 'title';
  if (code === 'BODY_MISSING') return 'body';
  return null;
}

interface FieldErrors {
  title?: string;
  summary?: string;
  body?: string;
  date?: string;
  sourceUrl?: string;
  photo?: string;
}

const INPUT_CLASS =
  'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-mnu-500/40 disabled:bg-slate-100';

function FieldShell({
  id,
  label,
  error,
  counter,
  warnings,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  counter?: ReactNode;
  warnings?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={id} className="block font-bold text-slate-700">
          {label}
        </label>
        {counter}
      </div>
      {children}
      {warnings}
      {error && <p className="mt-1 text-[11px] font-bold text-rose-600">{error}</p>}
    </div>
  );
}

function WarningList({ warnings, field }: { warnings: NewsFetchWarning[]; field: WarningField }) {
  const matched = warnings.filter((warning) => warningFieldFor(warning.code) === field);
  if (matched.length === 0) return null;
  return (
    <div className="mt-1 space-y-1">
      {matched.map((warning) => (
        <p key={warning.code} role="note" className="text-[11px] font-bold text-amber-700">
          {warning.message}
        </p>
      ))}
    </div>
  );
}

function Counter({ testId, length, max }: { testId: string; length: number; max: number }) {
  return (
    <span
      data-testid={testId}
      className={`text-[11px] font-bold ${length > max ? 'text-rose-600' : 'text-slate-400'}`}
    >
      {length} / {max} {AR.news.counterSuffix}
    </span>
  );
}

/**
 * Create/edit news form (T055+T056): a fetch panel on top (Facebook link →
 * «جلب البيانات» → the preview fills the form, switches the excerpt flag ON
 * and shows each warning against its field; a coded failure shows its
 * Arabic taxonomy message and leaves manual entry fully intact; fetching
 * NEVER saves) and the manual fields below with live character counters,
 * Arabic validation, a pre-submit duplicate warning (excludeId in edit
 * mode), and the PATCH photo rule — an unchanged photo is omitted from the
 * payload and `photoUrl` is never submitted; the existing-photo preview
 * loads through the T036 blob mechanism.
 */
interface NewsFormProps {
  id?: string;
  initialItem: NewsDetailDTO | null;
}

function NewsForm({ id, initialItem }: NewsFormProps) {
  const isEdit = Boolean(id && initialItem);
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [title, setTitle] = useState(initialItem?.title ?? '');
  const [dateValue, setDateValue] = useState(
    initialItem ? toInputDateValue(initialItem.date) : ''
  );
  const [sourceUrl, setSourceUrl] = useState(initialItem?.sourceUrl ?? '');
  const [summary, setSummary] = useState(initialItem?.summary ?? '');
  const [body, setBody] = useState(initialItem?.body ?? '');
  const [isExcerpt, setIsExcerpt] = useState(initialItem?.isExcerpt ?? false);
  const [newPhoto, setNewPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState('');
  const [photoProcessing, setPhotoProcessing] = useState(false);

  const [fetchUrl, setFetchUrl] = useState(initialItem?.sourceUrl ?? '');
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [warnings, setWarnings] = useState<NewsFetchWarning[]>([]);

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // The stored photo previews through its signed render URL (native <img>,
  // photo-loading fix); a freshly picked photo previews as its data URL.
  const existingSrc =
    isEdit && initialItem ? resolveApiUrl(initialItem.photoSrc) : null;
  const previewSrc = newPhoto ?? existingSrc;

  async function handleFetch() {
    const url = fetchUrl.trim();
    if (!url || fetching) return;
    setFetching(true);
    setFetchError('');
    try {
      const { preview } = await fetchNewsPreview(url);
      setTitle(preview.title);
      setSummary(preview.summary);
      setBody(preview.body);
      if (preview.date) setDateValue(toInputDateValue(preview.date));
      if (preview.photo) setNewPhoto(preview.photo);
      setSourceUrl(preview.sourceUrl);
      setIsExcerpt(true);
      setWarnings(preview.warnings);
      setDuplicateWarning(false);
    } catch (error) {
      // Coded failure: show the Arabic taxonomy message from the response
      // body and leave every manually entered field untouched.
      setFetchError(extractApiErrorMessage(error));
      setWarnings([]);
    } finally {
      setFetching(false);
    }
  }

  async function handlePhotoFile(file: File | undefined) {
    if (!file) return;
    setPhotoError('');
    setPhotoProcessing(true);
    try {
      const dataUrl = await downscaleImageFileToDataUrl(file);
      setNewPhoto(dataUrl);
    } catch {
      setPhotoError(AR.news.photoInvalid);
    } finally {
      setPhotoProcessing(false);
    }
  }

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (!title.trim()) errors.title = AR.news.titleRequired;
    else if (title.length > 200) errors.title = AR.news.titleTooLong;
    if (!summary.trim()) errors.summary = AR.news.summaryRequired;
    else if (summary.length > 300) errors.summary = AR.news.summaryTooLong;
    if (!body.trim()) errors.body = AR.news.bodyRequired;
    else if (body.length > 20_000) errors.body = AR.news.bodyTooLong;
    if (!dateValue) errors.date = AR.news.dateRequired;
    if (isExcerpt && !sourceUrl.trim()) errors.sourceUrl = AR.news.sourceRequiredForExcerpt;
    // FR-012 / data-model §2.1: a published item always has a photo. On
    // create the photo must come from an upload or a fetch preview; on
    // edit the stored photo always exists, so no new photo is required.
    if (!isEdit && !newPhoto) errors.photo = AR.news.photoRequired;
    return errors;
  }

  async function doSave() {
    setSubmitting(true);
    setSubmitError('');
    try {
      if (isEdit && id) {
        const payload: NewsUpdatePayload = {
          title: title.trim(),
          summary: summary.trim(),
          body: body.trim(),
          date: dateValue,
          sourceUrl: sourceUrl.trim(),
          isExcerpt,
          // Unchanged photo: `photo` is omitted entirely; `photoUrl` is
          // never submitted. A replaced photo sends its new data URL.
          ...(newPhoto ? { photo: newPhoto } : {}),
        };
        await updateNewsItem(id, payload);
      } else {
        const payload: NewsCreatePayload = {
          title: title.trim(),
          summary: summary.trim(),
          body: body.trim(),
          date: dateValue,
          sourceUrl: sourceUrl.trim(),
          isExcerpt,
          ...(newPhoto ? { photo: newPhoto } : {}),
        };
        await createNewsItem(payload);
      }
      showToast({ type: 'success', message: AR.news.savedToast });
      navigate('/news/manage');
    } catch (error) {
      setSubmitError(extractApiErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError('');
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    // Pre-submit duplicate check (warning, not a hard block). In edit mode
    // excludeId suppresses the item's own unchanged link.
    const trimmedSource = sourceUrl.trim();
    if (trimmedSource && !duplicateWarning) {
      try {
        const result = await checkNewsSourceExists(trimmedSource, isEdit ? id : undefined);
        if (result.exists) {
          setDuplicateWarning(true);
          return;
        }
      } catch {
        // A failed check never blocks saving; the server flags duplicates
        // on the create/update response as well.
      }
    }
    await doSave();
  }

  async function handleDeleteConfirmed() {
    if (!id) return;
    setDeleting(true);
    try {
      await deleteNewsItem(id);
      setDeleteOpen(false);
      showToast({ type: 'success', message: AR.news.deletedToast });
      navigate('/news/manage');
    } catch (error) {
      setSubmitError(extractApiErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <section className="glass-card space-y-5 rounded-3xl p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-xl font-black text-slate-800 sm:text-2xl">
              {isEdit ? AR.news.editNews : AR.news.addNews}
            </h1>
            <Link
              to="/news/manage"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowRight className="h-4 w-4" />
              <span>{AR.news.backToManage}</span>
            </Link>
          </div>

          {/* Fetch panel (T055) */}
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
            <h2 className="text-sm font-black text-mnu-600">{AR.news.fetchPanelTitle}</h2>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-56 flex-1">
                <label htmlFor="news-fetch-url" className="mb-1 block font-bold text-slate-700">
                  {AR.news.fetchUrlLabel}
                </label>
                <input
                  id="news-fetch-url"
                  type="url"
                  value={fetchUrl}
                  onChange={(event) => setFetchUrl(event.target.value)}
                  placeholder={AR.news.fetchUrlPlaceholder}
                  className={INPUT_CLASS}
                />
              </div>
              <button
                type="button"
                onClick={handleFetch}
                disabled={fetching}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-mnu-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-mnu-600 disabled:opacity-60"
              >
                {fetching ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>{fetching ? AR.news.fetching : AR.news.fetchButton}</span>
              </button>
            </div>
            {fetchError && (
              <p role="alert" className="text-xs font-bold text-rose-600">
                {fetchError}
              </p>
            )}
          </section>

          {submitError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {duplicateWarning && (
            <div role="alert" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-800">
              <p>{AR.news.duplicateWarning}</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void doSave()}
                  disabled={submitting}
                  className="cursor-pointer rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-amber-700 disabled:opacity-60"
                >
                  {AR.news.duplicateProceed}
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicateWarning(false)}
                  className="cursor-pointer rounded-xl bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
                >
                  {AR.common.cancel}
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-5 text-xs">
            <FieldShell
              id="news-title"
              label={AR.news.formTitleLabel}
              error={fieldErrors.title}
              counter={<Counter testId="news-title-counter" length={title.length} max={200} />}
              warnings={<WarningList warnings={warnings} field="title" />}
            >
              <input
                id="news-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className={INPUT_CLASS}
              />
            </FieldShell>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FieldShell
                id="news-date"
                label={AR.news.formDateLabel}
                error={fieldErrors.date}
                warnings={<WarningList warnings={warnings} field="date" />}
              >
                <input
                  id="news-date"
                  type="date"
                  value={dateValue}
                  onChange={(event) => setDateValue(event.target.value)}
                  className={INPUT_CLASS}
                />
              </FieldShell>

              <FieldShell id="news-source-url" label={AR.news.formSourceUrlLabel} error={fieldErrors.sourceUrl}>
                <input
                  id="news-source-url"
                  type="url"
                  value={sourceUrl}
                  onChange={(event) => {
                    setSourceUrl(event.target.value);
                    setDuplicateWarning(false);
                  }}
                  className={INPUT_CLASS}
                />
              </FieldShell>
            </div>

            <div>
              <span className="mb-1 block font-bold text-slate-700">{AR.news.formPhotoLabel}</span>
              {previewSrc && (
                <img
                  src={previewSrc}
                  alt={title}
                  className="mb-3 h-40 w-full max-w-md rounded-2xl border border-slate-200 object-cover"
                />
              )}
              <label
                className={`inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 font-bold text-slate-700 transition ${
                  photoProcessing ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-mnu-300 hover:text-mnu-600'
                }`}
              >
                {photoProcessing ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <ImagePlus className="h-4 w-4" />
                )}
                <span>{AR.news.formPhotoLabel}</span>
                <input
                  id="news-photo"
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  disabled={photoProcessing}
                  onChange={(event) => {
                    void handlePhotoFile(event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
              </label>
              <WarningList warnings={warnings} field="photo" />
              {photoError && <p className="mt-1 text-[11px] font-bold text-rose-600">{photoError}</p>}
              {fieldErrors.photo && (
                <p className="mt-1 text-[11px] font-bold text-rose-600">{fieldErrors.photo}</p>
              )}
            </div>

            <FieldShell
              id="news-summary"
              label={AR.news.formSummaryLabel}
              error={fieldErrors.summary}
              counter={<Counter testId="news-summary-counter" length={summary.length} max={300} />}
            >
              <textarea
                id="news-summary"
                rows={3}
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
                className={INPUT_CLASS}
              />
            </FieldShell>

            <FieldShell
              id="news-body"
              label={AR.news.formBodyLabel}
              error={fieldErrors.body}
              counter={<Counter testId="news-body-counter" length={body.length} max={20_000} />}
              warnings={<WarningList warnings={warnings} field="body" />}
            >
              <textarea
                id="news-body"
                rows={8}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                className={INPUT_CLASS}
              />
            </FieldShell>

            <label className="flex cursor-pointer items-center gap-2 font-bold text-slate-700">
              <input
                type="checkbox"
                checked={isExcerpt}
                onChange={(event) => setIsExcerpt(event.target.checked)}
                className="accent-mnu-500"
              />
              <span>{AR.news.formExcerptLabel}</span>
            </label>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
              {isEdit && (
                <button
                  type="button"
                  onClick={() => setDeleteOpen(true)}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 font-bold text-rose-700 transition hover:bg-rose-600 hover:text-white"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>{AR.common.delete}</span>
                </button>
              )}
              <Link
                to="/news/manage"
                className="rounded-xl bg-slate-100 px-4 py-2.5 font-bold text-slate-700 transition hover:bg-slate-200"
              >
                {AR.common.cancel}
              </Link>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-mnu-500 px-5 py-2.5 font-bold text-white shadow-md transition hover:bg-mnu-600 disabled:opacity-60"
              >
                {submitting ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                <span>{submitting ? AR.common.saving : AR.common.save}</span>
              </button>
            </div>
          </form>
        </section>
      </main>

      <ConfirmDialog
        isOpen={deleteOpen}
        title={AR.news.deleteConfirmTitle}
        message={AR.news.deleteConfirmText}
        loading={deleting}
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}

/**
 * Route wrapper: in edit mode it loads the item first, then mounts the
 * form keyed by the item id with the loaded values as its initial state
 * (no setState-in-effect hydration); create mode mounts an empty form.
 */
export function NewsFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const { item, status } = useNewsDetail(isEdit ? id : undefined);

  if (!isEdit) {
    return <NewsForm initialItem={null} />;
  }

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen flex-col">
        <Navbar />
        <main className="flex flex-1 items-center justify-center p-4">
          <p className="text-sm font-bold text-mnu-600">{AR.common.loading}</p>
        </main>
      </div>
    );
  }

  if (status !== 'success' || !item) {
    return (
      <div className="flex min-h-screen flex-col">
        <Navbar />
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
          <div
            role="alert"
            className="space-y-4 rounded-3xl border border-rose-200 bg-rose-50 p-8 text-center"
          >
            <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
            <p className="text-sm font-bold text-rose-800">
              {status === 'not-found' ? AR.news.notFoundTitle : AR.news.detailLoadError}
            </p>
            <Link
              to="/news/manage"
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-rose-700"
            >
              <ArrowRight className="h-4 w-4" />
              <span>{AR.news.backToManage}</span>
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return <NewsForm key={item._id} id={id} initialItem={item} />;
}
