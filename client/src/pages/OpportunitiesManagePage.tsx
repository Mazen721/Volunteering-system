import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Archive,
  ArrowUpDown,
  CalendarClock,
  CalendarPlus,
  LayoutGrid,
  RefreshCw,
  Search,
} from 'lucide-react';
import { apiClient, extractApiErrorMessage } from '../api/client';
import { fetchAllOpportunities } from '../api/opportunities';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Navbar } from '../components/Navbar';
import { ApplicantsModal } from '../components/opportunities/ApplicantsModal';
import { CompleteOpportunityDialog } from '../components/opportunities/CompleteOpportunityDialog';
import { OpportunityManageCard } from '../components/opportunities/OpportunityManageCard';
import { AR } from '../constants/ar';
import { useAuth } from '../context/authContext';
import { useToast } from '../context/toastContext';
import type { Opportunity, OpportunityResponse } from '../types';
import { formatNumber } from '../utils/format';
import { canManageOpportunity, isClosedOpportunity } from '../utils/opportunityAccess';
import {
  MANAGE_SORT_KEYS,
  isArchivedOpportunity,
  newestCurrentOpportunityId,
  selectManageOpportunities,
  type ManageSortKey,
  type ManageTab,
} from '../utils/opportunityStateLine';

async function fetchOpportunities(): Promise<Opportunity[]> {
  const response = await fetchAllOpportunities();
  return response.opportunities;
}

/**
 * Organizer management page for opportunities: a lean card grid (the student
 * card language) split into «الفرص الحالية» and «الأرشيف» tabs, with search
 * and a quiet sort select. Publishing, cancellation, completion and
 * applicant review run from the cards through the same flows as before.
 */
export function OpportunitiesManagePage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<ManageTab>('current');
  const [sort, setSort] = useState<ManageSortKey>('newest');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Opportunity | null>(null);
  const [completeTarget, setCompleteTarget] = useState<Opportunity | null>(null);
  const [applicantsTarget, setApplicantsTarget] = useState<Opportunity | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    let cancelled = false;
    fetchOpportunities()
      .then((items) => {
        if (cancelled) return;
        setOpportunities(items);
        setError('');
      })
      .catch((requestError: unknown) => {
        if (cancelled) return;
        setError(extractApiErrorMessage(requestError));
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Dashboard action blocks deep-link here with ?applicants=<id> to open the
  // applicants review of one opportunity directly.
  const applicantsParam = searchParams.get('applicants');
  const deepLinkedApplicantsTarget =
    applicantsParam && !loading
      ? (opportunities.find((opportunity) => opportunity._id === applicantsParam) ?? null)
      : null;
  const effectiveApplicantsTarget = applicantsTarget ?? deepLinkedApplicantsTarget;

  function handleApplicantsClose() {
    setApplicantsTarget(null);
    if (applicantsParam) {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('applicants');
          return next;
        },
        { replace: true }
      );
    }
  }

  // The dashboard «بانتظار الإتمام» block deep-links here with ?complete=<id>
  // to open the completion dialog of that exact opportunity directly. The
  // deep link only takes effect when the opportunity is completable by the
  // current user (same conditions as its «إتمام الفرصة» button); a stale or
  // foreign id simply leaves the normal manage page untouched.
  const completeParam = searchParams.get('complete');
  const deepLinkedCompleteCandidate =
    completeParam && !loading
      ? (opportunities.find((opportunity) => opportunity._id === completeParam) ?? null)
      : null;
  const deepLinkedCompleteTarget =
    deepLinkedCompleteCandidate &&
    user &&
    canManageOpportunity(deepLinkedCompleteCandidate, user) &&
    deepLinkedCompleteCandidate.status === 'published' &&
    deepLinkedCompleteCandidate.phase === 'ended'
      ? deepLinkedCompleteCandidate
      : null;
  const effectiveCompleteTarget = completeTarget ?? deepLinkedCompleteTarget;

  function handleCompleteClose() {
    setCompleteTarget(null);
    if (completeParam) {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('complete');
          return next;
        },
        { replace: true }
      );
    }
  }

  async function handleRefresh() {
    setLoading(true);
    setError('');
    try {
      setOpportunities(await fetchOpportunities());
    } catch (requestError) {
      setError(extractApiErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  }

  const currentCount = useMemo(
    () => opportunities.filter((opportunity) => !isArchivedOpportunity(opportunity)).length,
    [opportunities]
  );
  const archiveCount = opportunities.length - currentCount;
  const newestId = useMemo(() => newestCurrentOpportunityId(opportunities), [opportunities]);
  const visibleOpportunities = useMemo(
    () => selectManageOpportunities(opportunities, { tab, search, sort }),
    [opportunities, tab, search, sort]
  );

  async function handlePublish(opportunity: Opportunity) {
    setBusyId(opportunity._id);
    try {
      const response = await apiClient.post<OpportunityResponse>(
        `/opportunities/${encodeURIComponent(opportunity._id)}/publish`
      );
      setOpportunities((previous) =>
        previous.map((entry) =>
          entry._id === opportunity._id ? response.data.opportunity : entry
        )
      );
      showToast({ type: 'success', message: AR.opportunities.publishSuccess });
    } catch (requestError) {
      showToast({ type: 'error', message: extractApiErrorMessage(requestError) });
    } finally {
      setBusyId(null);
    }
  }

  function handleCompleted(updated: Opportunity) {
    setOpportunities((previous) =>
      previous.map((entry) => (entry._id === updated._id ? updated : entry))
    );
    setCompleteTarget(null);
    showToast({ type: 'success', message: AR.opportunities.completeSuccess });
  }

  async function handleCancelConfirmed() {
    if (!cancelTarget) return;
    const targetId = cancelTarget._id;
    setBusyId(targetId);
    try {
      const response = await apiClient.post<OpportunityResponse>(
        `/opportunities/${encodeURIComponent(targetId)}/cancel`
      );
      setOpportunities((previous) =>
        previous.map((entry) => (entry._id === targetId ? response.data.opportunity : entry))
      );
      showToast({ type: 'success', message: AR.opportunities.cancelSuccess });
      setCancelTarget(null);
    } catch (requestError) {
      showToast({ type: 'error', message: extractApiErrorMessage(requestError) });
    } finally {
      setBusyId(null);
    }
  }

  const tabButtonClasses = (active: boolean) =>
    `inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer ${
      active ? 'bg-mnu-500 text-white shadow' : 'text-slate-600 hover:text-mnu-600'
    }`;
  const tabCountClasses = (active: boolean) =>
    `inline-flex items-center justify-center min-w-6 px-1.5 py-0.5 rounded-full text-[11px] font-black ${
      active ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
    }`;

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <section className="glass-card rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-mnu-500/10 text-mnu-500 flex items-center justify-center shrink-0">
                <CalendarClock className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-black text-slate-800">
                  {AR.opportunities.pageTitle}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  {AR.opportunities.pageSubtitle}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleRefresh}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                <span>{AR.dashboard.refreshButton}</span>
              </button>
              <Link
                to="/opportunities/new"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-mnu-500 hover:bg-mnu-600 text-white text-xs font-bold transition shadow-md"
              >
                <CalendarPlus className="w-4 h-4" />
                <span>{AR.opportunities.addOpportunityBtn}</span>
              </Link>
            </div>
          </div>

          {user?.role === 'dean' && (
            <p className="text-[11px] font-semibold text-slate-500">
              {AR.opportunities.deanScopeNote}
            </p>
          )}

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label={AR.opportunities.pageTitle}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={AR.opportunities.searchPlaceholder}
                className="w-full pr-10 pl-3 py-2.5 bg-white/80 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-mnu-500/40"
              />
            </div>
            <div className="relative shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                aria-label={AR.opportunities.sortLabel}
                value={sort}
                onChange={(event) => setSort(event.target.value as ManageSortKey)}
                className="appearance-none pr-8 pl-3 py-2 bg-white/60 border border-slate-200/80 rounded-lg text-[11px] font-semibold text-slate-500 focus:outline-none focus:ring-2 focus:ring-mnu-500/30 cursor-pointer"
              >
                {MANAGE_SORT_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {AR.opportunities.sortOptions[key]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            role="tablist"
            aria-label={AR.opportunities.pageTitle}
            className="inline-flex items-center gap-1 p-1 rounded-2xl bg-slate-100 border border-slate-200/70"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'current'}
              onClick={() => setTab('current')}
              className={tabButtonClasses(tab === 'current')}
            >
              <LayoutGrid className="w-4 h-4" />
              <span>{AR.opportunities.currentTab}</span>
              <span className={tabCountClasses(tab === 'current')}>
                {formatNumber(currentCount)}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'archive'}
              onClick={() => setTab('archive')}
              className={tabButtonClasses(tab === 'archive')}
            >
              <Archive className="w-4 h-4" />
              <span>{AR.opportunities.archiveTab}</span>
              <span className={tabCountClasses(tab === 'archive')}>
                {formatNumber(archiveCount)}
              </span>
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs font-bold text-mnu-500">
              {AR.opportunities.loading}
            </div>
          ) : error ? (
            <div
              role="alert"
              className="p-6 rounded-2xl bg-rose-50 border border-rose-200 text-center space-y-3"
            >
              <AlertCircle className="w-7 h-7 text-rose-600 mx-auto" />
              <p className="text-sm font-bold text-rose-800">{AR.opportunities.errorTitle}</p>
              <p className="text-xs text-rose-700">{error}</p>
              <button
                type="button"
                onClick={handleRefresh}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{AR.common.retry}</span>
              </button>
            </div>
          ) : visibleOpportunities.length === 0 ? (
            <div className="p-10 text-center text-xs sm:text-sm font-bold text-slate-500">
              {tab === 'archive' ? AR.opportunities.archiveEmpty : AR.opportunities.currentEmpty}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
              {visibleOpportunities.map((opportunity) => (
                <OpportunityManageCard
                  key={opportunity._id}
                  opportunity={opportunity}
                  manageable={user ? canManageOpportunity(opportunity, user) : false}
                  busy={busyId === opportunity._id}
                  isNewest={tab === 'current' && opportunity._id === newestId}
                  onApplicants={setApplicantsTarget}
                  onPublish={handlePublish}
                  onCancel={setCancelTarget}
                  onComplete={setCompleteTarget}
                />
              ))}
            </div>
          )}
        </section>
      </main>

      <ApplicantsModal
        isOpen={effectiveApplicantsTarget !== null}
        opportunityId={effectiveApplicantsTarget?._id ?? null}
        opportunityTitle={effectiveApplicantsTarget?.title ?? ''}
        isClosed={
          effectiveApplicantsTarget ? isClosedOpportunity(effectiveApplicantsTarget) : false
        }
        onClose={handleApplicantsClose}
      />

      <CompleteOpportunityDialog
        opportunity={effectiveCompleteTarget}
        onClose={handleCompleteClose}
        onCompleted={handleCompleted}
      />

      <ConfirmDialog
        isOpen={cancelTarget !== null}
        title={AR.opportunities.cancelConfirmTitle}
        message={AR.opportunities.cancelConfirmMessage}
        loading={busyId === cancelTarget?._id}
        confirmLabel={AR.opportunities.cancelBtn}
        loadingLabel={AR.opportunities.cancelling}
        onConfirm={handleCancelConfirmed}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
