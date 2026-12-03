import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  Handshake,
  Mail,
  MessageCircle,
  Phone,
  PhoneCall,
  Rocket,
  StickyNote,
  Trash2,
  User,
  XCircle,
} from 'lucide-react';
import {
  convertPartnershipRequest,
  deletePartnershipRequest,
  fetchPartnershipRequest,
  updatePartnershipRequest,
} from '../api/partnership';
import { extractApiErrorMessage } from '../api/client';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Navbar } from '../components/Navbar';
import { PartnershipStatusChip } from '../components/partnership/PartnershipStatusChip';
import { AR } from '../constants/ar';
import { PARTNERSHIP_REQUEST_STATUSES } from '../constants/enums';
import type { PartnershipRequestStatus } from '../constants/enums';
import { useToast } from '../context/toastContext';
import type { PartnershipRequestDTO } from '../types';
import { formatDateAr, formatNumber } from '../utils/format';

function DataField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-bold text-slate-400">{label}</p>
      <p className="text-sm font-extrabold text-slate-800">{value}</p>
    </div>
  );
}

function buildWhatsAppUrl(request: PartnershipRequestDTO): string {
  const message = AR.partnership.whatsappMessage
    .replace('{contactName}', request.contactName)
    .replace('{orgName}', request.orgName)
    .replace('{activityTitle}', request.activityTitle);
  const international = `20${request.phone.replace(/^0/, '')}`;
  return `https://wa.me/${international}?text=${encodeURIComponent(message)}`;
}

/**
 * Admin detail for one partnership request: the submitted activity data, a
 * contact card (WhatsApp with a prefilled message / call / email), and the
 * review controls — status, internal notes, delete, and the gold
 * «تحويل إلى فرصة تطوعية» conversion into a draft opportunity.
 */
export function PartnershipRequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [request, setRequest] = useState<PartnershipRequestDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<PartnershipRequestStatus>('new');
  const [internalNotes, setInternalNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [converting, setConverting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError('');
    try {
      const result = await fetchPartnershipRequest(id);
      setRequest(result.request);
      setStatus(result.request.status);
      setInternalNotes(result.request.internalNotes);
    } catch (loadError) {
      setError(extractApiErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave() {
    if (!request) return;
    setSaving(true);
    try {
      const result = await updatePartnershipRequest(request._id, { status, internalNotes });
      setRequest(result.request);
      showToast({ type: 'success', message: AR.partnership.internalNotesSavedToast });
    } catch (saveError) {
      showToast({ type: 'error', message: extractApiErrorMessage(saveError) });
    } finally {
      setSaving(false);
    }
  }

  async function handleConvert() {
    if (!request) return;
    setConverting(true);
    try {
      const result = await convertPartnershipRequest(request._id);
      setRequest(result.request);
      setStatus(result.request.status);
      showToast({ type: 'success', message: AR.partnership.convertedToast });
    } catch (convertError) {
      showToast({ type: 'error', message: extractApiErrorMessage(convertError) });
    } finally {
      setConverting(false);
    }
  }

  async function handleDeleteConfirmed() {
    if (!request) return;
    setDeleting(true);
    try {
      await deletePartnershipRequest(request._id);
      showToast({ type: 'success', message: AR.partnership.deletedToast });
      navigate('/partnership-requests', { replace: true });
    } catch (deleteError) {
      showToast({ type: 'error', message: extractApiErrorMessage(deleteError) });
      setDeleting(false);
      setDeleteOpen(false);
    }
  }

  return (
    <div className="min-h-screen pb-16">
      <Navbar />
      <main className="mx-auto max-w-5xl space-y-6 px-4 pt-8 sm:px-6 lg:px-8">
        <Link
          to="/partnership-requests"
          className="inline-flex items-center gap-1.5 text-xs font-extrabold text-mnu-600 hover:underline"
        >
          <ArrowRight className="h-4 w-4" />
          {AR.partnership.backToList}
        </Link>

        {loading && <p className="text-sm font-bold text-mnu-600">{AR.common.loading}</p>}

        {!loading && (error || !request) && (
          <div role="alert" className="glass-card space-y-3 rounded-3xl p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-rose-600">
              <XCircle className="h-5 w-5" />
              {error || AR.partnership.detailLoadError}
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="cursor-pointer rounded-xl bg-mnu-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-mnu-600"
            >
              {AR.common.retry}
            </button>
          </div>
        )}

        {!loading && request && (
          <>
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h1 className="flex items-center gap-2 text-xl font-black text-slate-800 sm:text-2xl">
                  <Handshake className="h-6 w-6 text-mnu-500" />
                  {request.orgName}
                </h1>
                <p className="text-xs font-bold text-slate-500 sm:text-sm">
                  {request.activityTitle} —{' '}
                  {AR.partnership.receivedAt.replace('{date}', formatDateAr(request.createdAt))}
                </p>
              </div>
              <PartnershipStatusChip status={request.status} />
            </header>

            <section className="glass-card space-y-5 rounded-3xl p-6">
              <h2 className="text-sm font-black text-slate-800">
                {AR.partnership.activityDataTitle}
              </h2>
              <div className="grid gap-5 sm:grid-cols-2">
                <DataField label={AR.partnership.activityTitle} value={request.activityTitle} />
                <DataField
                  label={AR.partnership.orgType}
                  value={AR.partnership.orgTypes[request.orgType]}
                />
                <DataField label={AR.partnership.location} value={request.location} />
                <DataField
                  label={AR.partnership.proposedDate}
                  value={formatDateAr(request.proposedDate)}
                />
                <DataField
                  label={AR.partnership.volunteersNeeded}
                  value={
                    request.volunteersNeeded != null
                      ? AR.partnership.volunteersNeededValue.replace(
                          '{count}',
                          formatNumber(request.volunteersNeeded)
                        )
                      : '—'
                  }
                />
                <DataField
                  label={AR.partnership.supportRequested}
                  value={request.supportTypes
                    .map((value) => AR.partnership.supportTypeLabels[value])
                    .join('، ')}
                />
              </div>
              <div className="space-y-1">
                <p className="text-[11px] font-bold text-slate-400">
                  {AR.partnership.activityDescription}
                </p>
                <p className="text-sm font-semibold leading-relaxed text-slate-700">
                  {request.activityDescription}
                </p>
              </div>
              {request.notes && (
                <div className="space-y-1">
                  <p className="text-[11px] font-bold text-slate-400">{AR.partnership.orgNotes}</p>
                  <p className="text-sm font-semibold leading-relaxed text-slate-700">
                    {request.notes}
                  </p>
                </div>
              )}
            </section>

            <section className="glass-card space-y-4 rounded-3xl p-6">
              <h2 className="text-sm font-black text-slate-800">
                {AR.partnership.contactDataTitle}
              </h2>
              <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
                <span className="inline-flex items-center gap-2 text-sm font-extrabold text-slate-800">
                  <User className="h-4 w-4 text-slate-400" />
                  {request.contactName}
                </span>
                <span className="inline-flex items-center gap-2 text-sm font-extrabold text-slate-800">
                  <Phone className="h-4 w-4 text-slate-400" />
                  <span dir="ltr">{request.phone}</span>
                </span>
                {request.email && (
                  <span className="inline-flex items-center gap-2 text-sm font-extrabold text-slate-800">
                    <Mail className="h-4 w-4 text-slate-400" />
                    <span dir="ltr">{request.email}</span>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={buildWhatsAppUrl(request)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-emerald-600"
                >
                  <MessageCircle className="h-4 w-4" />
                  {AR.partnership.whatsapp}
                </a>
                <a
                  href={`tel:${request.phone}`}
                  className="inline-flex items-center gap-2 rounded-xl bg-mnu-500 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-mnu-600"
                >
                  <PhoneCall className="h-4 w-4" />
                  {AR.partnership.call}
                </a>
                {request.email && (
                  <a
                    href={`mailto:${request.email}`}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-700 transition hover:border-mnu-500/50"
                  >
                    <Mail className="h-4 w-4" />
                    {AR.partnership.emailAction}
                  </a>
                )}
              </div>
            </section>

            <section className="glass-card space-y-5 rounded-3xl p-6">
              <h2 className="text-sm font-black text-slate-800">{AR.partnership.manageTitle}</h2>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-500">{AR.partnership.statusLabel}</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label={AR.partnership.statusLabel}>
                  {PARTNERSHIP_REQUEST_STATUSES.map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setStatus(value)}
                      aria-pressed={status === value}
                      className={`rounded-full px-4 py-2 text-xs font-extrabold transition cursor-pointer ${
                        status === value
                          ? 'bg-mnu-500 text-white shadow-md'
                          : 'border border-slate-200 bg-white text-slate-600 hover:border-mnu-500/50'
                      }`}
                    >
                      {AR.partnership.statusLabels[value]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="partnership-internal-notes"
                  className="flex items-center gap-1.5 text-xs font-bold text-slate-700"
                >
                  <StickyNote className="h-4 w-4 text-slate-400" />
                  {AR.partnership.internalNotes}
                </label>
                <textarea
                  id="partnership-internal-notes"
                  value={internalNotes}
                  onChange={(event) => setInternalNotes(event.target.value)}
                  rows={3}
                  placeholder={AR.partnership.internalNotesPlaceholder}
                  className="w-full px-4 py-3 bg-white/80 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-mnu-500/40"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="rounded-xl bg-mnu-500 px-5 py-2.5 text-xs font-extrabold text-white transition hover:bg-mnu-600 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? AR.common.saving : AR.common.save}
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-extrabold text-rose-700 transition hover:bg-rose-600 hover:text-white cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                  {AR.partnership.delete}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
                {request.convertedOpportunityId ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-extrabold text-emerald-700">
                      <Rocket className="h-4 w-4" />
                      {AR.partnership.convertedBadge}
                    </span>
                    <Link
                      to={`/opportunities/manage/${encodeURIComponent(request.convertedOpportunityId)}`}
                      className="inline-flex items-center gap-2 rounded-2xl bg-mnu-gold px-5 py-3 text-xs font-black text-mnu-700 transition hover:brightness-105 shadow-lg shadow-mnu-gold/30"
                    >
                      {AR.partnership.viewDraft}
                    </Link>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleConvert()}
                      disabled={converting}
                      className="inline-flex items-center gap-2 rounded-2xl bg-mnu-gold px-5 py-3 text-xs font-black text-mnu-700 transition hover:brightness-105 disabled:opacity-60 shadow-lg shadow-mnu-gold/30 cursor-pointer"
                    >
                      <Rocket className="h-4 w-4" />
                      {AR.partnership.convert}
                    </button>
                    <p className="text-[11px] font-bold text-slate-400">
                      {AR.partnership.convertHint}
                    </p>
                  </>
                )}
              </div>
            </section>
          </>
        )}
      </main>

      <ConfirmDialog
        isOpen={deleteOpen}
        title={AR.partnership.deleteConfirmTitle}
        message={AR.partnership.deleteConfirmText}
        loading={deleting}
        onConfirm={() => void handleDeleteConfirmed()}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}
