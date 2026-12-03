import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, CalendarDays, Handshake, MapPin, Rocket, XCircle } from 'lucide-react';
import { fetchPartnershipRequests } from '../api/partnership';
import { Navbar } from '../components/Navbar';
import { PartnershipStatusChip } from '../components/partnership/PartnershipStatusChip';
import { AR } from '../constants/ar';
import { PARTNERSHIP_REQUEST_STATUSES } from '../constants/enums';
import type { PartnershipRequestStatus } from '../constants/enums';
import type { PartnershipRequestDTO } from '../types';
import { formatDateAr } from '../utils/format';

type StatusFilter = PartnershipRequestStatus | 'all';

function RequestRow({ request }: { request: PartnershipRequestDTO }) {
  return (
    <Link
      to={`/partnership-requests/${encodeURIComponent(request._id)}`}
      className="flex items-center gap-4 rounded-3xl bg-white p-4 sm:p-5 shadow-sm border border-slate-100 transition hover:shadow-md"
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-mnu-700">
        <Building2 className="h-6 w-6 text-white/80" />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate text-sm font-black text-slate-800">{request.orgName}</p>
        <p className="truncate text-xs font-bold text-mnu-600">{request.activityTitle}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-500">
          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5">
            {AR.partnership.orgTypes[request.orgType]}
          </span>
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="h-3.5 w-3.5" />
            {AR.partnership.receivedAt.replace('{date}', formatDateAr(request.createdAt))}
          </span>
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5" />
            {request.location}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <PartnershipStatusChip status={request.status} />
        {request.convertedOpportunityId && (
          <span className="inline-flex items-center gap-1 rounded-full bg-mnu-50 border border-mnu-500/20 px-2.5 py-0.5 text-[11px] font-extrabold text-mnu-600">
            <Rocket className="h-3 w-3" />
            {AR.partnership.convertedBadge}
          </span>
        )}
      </div>
    </Link>
  );
}

/**
 * Admin review list for external partnership requests («طلبات الشراكة»):
 * newest first, with status filter chips. Every row opens the detail page
 * where the admin contacts the organisation and manages the request.
 */
export function PartnershipRequestsPage() {
  const [requests, setRequests] = useState<PartnershipRequestDTO[]>([]);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async (status: StatusFilter) => {
    setLoading(true);
    setError(false);
    try {
      const result = await fetchPartnershipRequests(status === 'all' ? undefined : status);
      setRequests(result.requests);
    } catch {
      setError(true);
      setRequests([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  return (
    <div className="min-h-screen pb-16">
      <Navbar />
      <main className="mx-auto max-w-5xl space-y-6 px-4 pt-8 sm:px-6 lg:px-8">
        <header className="space-y-1">
          <h1 className="flex items-center gap-2 text-xl font-black text-slate-800 sm:text-2xl">
            <Handshake className="h-6 w-6 text-mnu-500" />
            {AR.partnership.listTitle}
          </h1>
          <p className="text-xs text-slate-600 sm:text-sm">{AR.partnership.listSubtitle}</p>
        </header>

        <div className="flex flex-wrap gap-2" role="group" aria-label={AR.partnership.statusLabel}>
          <button
            type="button"
            onClick={() => setFilter('all')}
            aria-pressed={filter === 'all'}
            className={`rounded-full px-4 py-2 text-xs font-extrabold transition cursor-pointer ${
              filter === 'all'
                ? 'bg-mnu-500 text-white shadow-md'
                : 'border border-slate-200 bg-white text-slate-600 hover:border-mnu-500/50'
            }`}
          >
            {AR.partnership.filterAll}
          </button>
          {PARTNERSHIP_REQUEST_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setFilter(status)}
              aria-pressed={filter === status}
              className={`rounded-full px-4 py-2 text-xs font-extrabold transition cursor-pointer ${
                filter === status
                  ? 'bg-mnu-500 text-white shadow-md'
                  : 'border border-slate-200 bg-white text-slate-600 hover:border-mnu-500/50'
              }`}
            >
              {AR.partnership.statusLabels[status]}
            </button>
          ))}
        </div>

        {loading && <p className="text-sm font-bold text-mnu-600">{AR.common.loading}</p>}

        {!loading && error && (
          <div role="alert" className="glass-card space-y-3 rounded-3xl p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-rose-600">
              <XCircle className="h-5 w-5" />
              {AR.partnership.loadError}
            </div>
            <button
              type="button"
              onClick={() => void load(filter)}
              className="cursor-pointer rounded-xl bg-mnu-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-mnu-600"
            >
              {AR.common.retry}
            </button>
          </div>
        )}

        {!loading && !error && requests.length === 0 && (
          <div className="glass-card flex flex-col items-center gap-3 rounded-3xl p-10 text-center">
            <h2 className="text-base font-black text-slate-800">{AR.partnership.emptyTitle}</h2>
            <p className="max-w-md text-xs leading-relaxed text-slate-600">
              {filter === 'all' ? AR.partnership.emptyText : AR.partnership.emptyFilterText}
            </p>
          </div>
        )}

        {!loading && !error && requests.length > 0 && (
          <div className="space-y-3">
            {requests.map((request) => (
              <RequestRow key={request._id} request={request} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
