import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  ClipboardList,
  Clock3,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  UserRound,
  Users,
  XCircle,
} from 'lucide-react';
import { apiClient, extractApiErrorMessage } from '../api/client';
import { Navbar } from '../components/Navbar';
import {
  AbsenceBadge,
  CompactVolunteerList,
} from '../components/opportunities/CompactVolunteerList';
import { AR, INTEREST_LABELS } from '../constants/ar';
import { CATEGORIES } from '../constants/enums';
import { useAuth } from '../context/authContext';
import type {
  Application,
  LiveCounters,
  LiveOpportunityResponse,
  Opportunity,
  OpportunityApplicantsResponse,
  OpportunityResponse,
} from '../types';
import { byAbsenceCountThenName, byCheckInTime } from '../utils/attendeeLists';
import { resolveOpportunityCover } from '../utils/covers';
import { formatDateTimeAr, formatNumber } from '../utils/format';
import { canManageOpportunity } from '../utils/opportunityAccess';
import { getOpportunityStateLine } from '../utils/opportunityStateLine';

const DETAILS = AR.opportunities.details;

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-slate-100 last:border-b-0">
      <dt className="text-[11px] font-bold text-slate-500 shrink-0">{label}</dt>
      <dd className="text-xs font-black text-slate-800 text-left">{value}</dd>
    </div>
  );
}

function StatCard({
  label,
  value,
  classes,
  Icon,
}: {
  label: string;
  value: number;
  classes: string;
  Icon: typeof Users;
}) {
  return (
    <div className={`rounded-2xl border px-4 py-3.5 flex items-center gap-3 ${classes}`}>
      <Icon className="w-6 h-6 shrink-0" />
      <div>
        <p className="text-lg font-black leading-none">{formatNumber(value)}</p>
        <p className="text-[11px] font-bold mt-1 opacity-80">{label}</p>
      </div>
    </div>
  );
}

interface LiveData {
  counters: LiveCounters;
  attendees: Application[];
}

/**
 * Standing staff details page for one opportunity (admin/dean): the full
 * record — cover, every field, per-category seats, contact info — plus the
 * attendance record once the opportunity has run. Composed entirely from
 * the existing endpoints (opportunity, applications, live state); the live
 * payload is manager-only server-side, so read-only viewers and
 * not-yet-started opportunities get the applications summary instead of an
 * empty attendance record.
 */
export function OpportunityManageDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [applications, setApplications] = useState<Application[] | null>(null);
  const [live, setLive] = useState<LiveData | null>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState(id ? '' : DETAILS.errorTitle);
  const [reloadKey, setReloadKey] = useState(0);
  const [attendeesExpanded, setAttendeesExpanded] = useState(false);
  const [absentExpanded, setAbsentExpanded] = useState(false);

  useEffect(() => {
    if (!id) {
      return;
    }
    let cancelled = false;
    const encodedId = encodeURIComponent(id);

    apiClient
      .get<OpportunityResponse>(`/opportunities/${encodedId}`)
      .then(async (response) => {
        if (cancelled) return;
        const loaded = response.data.opportunity;
        setOpportunity(loaded);
        setError('');

        // Secondary payloads never sink the page: each degrades to its
        // fallback section on failure.
        const [applicationsResult, liveResult] = await Promise.allSettled([
          apiClient.get<OpportunityApplicantsResponse>(`/opportunities/${encodedId}/applications`),
          // The live endpoint is manager-only; only managers on an
          // opportunity that has started (or ended) have an attendance
          // record to show.
          user &&
          canManageOpportunity(loaded, user) &&
          (loaded.status === 'published' || loaded.status === 'completed') &&
          (loaded.phase === 'in_progress' || loaded.phase === 'ended')
            ? apiClient.get<LiveOpportunityResponse>(`/opportunities/${encodedId}/live`)
            : Promise.reject(new Error('live-not-applicable')),
        ]);
        if (cancelled) return;
        if (applicationsResult.status === 'fulfilled') {
          setApplications(applicationsResult.value.data.applications);
        }
        if (liveResult.status === 'fulfilled') {
          setLive({
            counters: liveResult.value.data.counters,
            attendees: liveResult.value.data.attendees,
          });
        }
      })
      .catch((requestError: unknown) => {
        if (!cancelled) {
          setError(extractApiErrorMessage(requestError));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // `user` is stable from the auth context for the page's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, reloadKey]);

  function handleRetry() {
    setLoading(true);
    setError('');
    setReloadKey((value) => value + 1);
  }

  const state = opportunity ? getOpportunityStateLine(opportunity) : null;
  const activeApplications = applications
    ? applications.filter((application) => application.status !== 'cancelled')
    : null;
  const attendedList = live
    ? live.attendees.filter((application) => application.attended).sort(byCheckInTime)
    : [];
  const absentList = live
    ? live.attendees.filter((application) => !application.attended).sort(byAbsenceCountThenName)
    : [];
  const totalCredited = attendedList.reduce(
    (sum, application) => sum + (application.hoursGranted ?? 0),
    0
  );
  const summaryCounts = activeApplications
    ? {
        pending: activeApplications.filter((a) => a.status === 'pending').length,
        accepted: activeApplications.filter((a) => a.status === 'accepted').length,
        waitlisted: activeApplications.filter((a) => a.status === 'waitlisted').length,
        rejected: activeApplications.filter((a) => a.status === 'rejected').length,
      }
    : null;

  return (
    <div className="min-h-screen pb-16">
      <Navbar />
      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 space-y-5">
        <Link
          to="/opportunities/manage"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-mnu-600 hover:text-mnu-700"
        >
          <ArrowRight className="w-4 h-4" />
          {DETAILS.backToManage}
        </Link>

        {loading && (
          <div className="glass-card rounded-3xl p-6 flex items-center gap-3 text-mnu-500 text-sm font-bold">
            <RefreshCw className="w-5 h-5 animate-spin" />
            {DETAILS.loading}
          </div>
        )}

        {error && !loading && (
          <div className="glass-card rounded-3xl p-6 space-y-3">
            <div className="flex items-center gap-2 text-rose-600 text-sm font-bold">
              <XCircle className="w-5 h-5" />
              {DETAILS.errorTitle}
            </div>
            <p className="text-xs text-slate-600">{error}</p>
            <button
              type="button"
              onClick={handleRetry}
              className="px-4 py-2 rounded-xl bg-mnu-500 hover:bg-mnu-600 text-white text-xs font-bold transition cursor-pointer"
            >
              {AR.common.retry}
            </button>
          </div>
        )}

        {opportunity && state && !loading && !error && (
          <>
            <div className="glass-card rounded-3xl overflow-hidden">
              <div className="relative">
                <img
                  src={resolveOpportunityCover(opportunity)}
                  alt=""
                  className={`w-full h-52 sm:h-64 object-cover ${
                    state.isArchived ? 'saturate-[.55]' : ''
                  }`}
                />
                <div className="absolute top-4 inset-x-4 flex items-start justify-between gap-2">
                  <span className="inline-flex items-center px-3 py-1.5 rounded-full bg-white/95 text-slate-700 border border-slate-200 text-[11px] font-bold shadow-sm">
                    {AR.opportunities.statuses[opportunity.status]}
                  </span>
                  {state.isLive ? (
                    <span className="inline-flex items-center px-3 py-1.5 rounded-full bg-rose-600 text-white text-[11px] font-black shadow">
                      {AR.opportunities.liveNowBadge}
                    </span>
                  ) : state.isArchived ? (
                    <span className="inline-flex items-center px-3 py-1.5 rounded-full bg-slate-600/90 text-white text-[11px] font-bold shadow-sm">
                      {AR.opportunities.endedBadge}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="p-6 sm:p-8 space-y-3">
                <h1 className="text-xl sm:text-2xl font-black text-slate-800">
                  {opportunity.title}
                </h1>
                <p className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-500">
                  <span className="flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-mnu-500" />
                    {opportunity.location.name}
                  </span>
                  <span className="text-slate-300">•</span>
                  <span>{opportunity.location.address}</span>
                  <span className="text-slate-300">•</span>
                  <span>{opportunity.faculty ?? AR.opportunities.allFaculties}</span>
                </p>
                <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                  {opportunity.description}
                </p>
                {opportunity.requirements && (
                  <div className="rounded-2xl bg-slate-50/80 border border-slate-100 px-4 py-3 space-y-1">
                    <h2 className="text-xs font-black text-slate-800">
                      {AR.studentPortal.details.requirementsLabel}
                    </h2>
                    <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                      {opportunity.requirements}
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {opportunity.fields.map((field) => (
                    <span
                      key={field}
                      className="px-2.5 py-1 rounded-full bg-mnu-500/10 text-mnu-600 text-[11px] font-bold"
                    >
                      {INTEREST_LABELS[field]}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <section className="glass-card rounded-3xl p-6 sm:p-8 space-y-5">
              <h2 className="text-sm font-black text-slate-800">{DETAILS.detailsTitle}</h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8">
                <DetailItem
                  label={AR.opportunities.columns.faculty}
                  value={opportunity.faculty ?? AR.opportunities.allFaculties}
                />
                <DetailItem
                  label={AR.opportunities.form.activityTypeLabel}
                  value={opportunity.activityType}
                />
                <DetailItem
                  label={AR.opportunities.startsLabel}
                  value={formatDateTimeAr(opportunity.startAt)}
                />
                <DetailItem
                  label={AR.opportunities.endsLabel}
                  value={formatDateTimeAr(opportunity.endAt)}
                />
                <DetailItem
                  label={AR.studentPortal.board.deadlineLabel}
                  value={formatDateTimeAr(opportunity.registrationDeadline)}
                />
                <DetailItem
                  label={AR.opportunities.columns.hours}
                  value={`${formatNumber(opportunity.hours)} ${AR.common.hourUnit}`}
                />
                <DetailItem
                  label={AR.opportunities.columns.approvalMode}
                  value={AR.opportunities.approvalModes[opportunity.approvalMode]}
                />
                <DetailItem
                  label={AR.opportunities.columns.status}
                  value={AR.opportunities.statuses[opportunity.status]}
                />
              </dl>

              <div className="space-y-2">
                <h3 className="text-xs font-black text-slate-800">
                  {DETAILS.seatsByCategoryTitle}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {CATEGORIES.map((category) => (
                    <div
                      key={category}
                      className="rounded-2xl bg-slate-50/80 border border-slate-100 px-4 py-3 text-center space-y-1"
                    >
                      <p className="text-[11px] font-bold text-slate-500">
                        {AR.categories[category]}
                      </p>
                      <p className="text-base font-black text-slate-800">
                        {formatNumber(opportunity.acceptedCounts[category])} /{' '}
                        {formatNumber(opportunity.slots[category])}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-400">
                        {DETAILS.seatsBoxCaption}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-1 border-t border-slate-100">
                <h3 className="text-xs font-black text-slate-800">{DETAILS.contactTitle}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600">
                  <p className="flex items-center gap-2">
                    <UserRound className="w-4 h-4 text-mnu-500" />
                    {opportunity.contactName}
                  </p>
                  <p className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-mnu-500" />
                    {opportunity.contactPhone}
                  </p>
                  <p className="flex items-center gap-2 break-all">
                    <Mail className="w-4 h-4 text-mnu-500" />
                    {opportunity.contactEmail}
                  </p>
                </div>
              </div>
            </section>

            {live ? (
              <section className="glass-card rounded-3xl p-6 sm:p-8 space-y-5">
                <h2 className="flex items-center gap-2 text-sm font-black text-slate-800">
                  <BadgeCheck className="w-5 h-5 text-[#b28e1f]" />
                  {DETAILS.attendanceTitle}
                </h2>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <StatCard
                    label={DETAILS.applicantsStat}
                    value={activeApplications?.length ?? 0}
                    classes="bg-slate-50 border-slate-300 text-slate-700"
                    Icon={Users}
                  />
                  <StatCard
                    label={DETAILS.acceptedStat}
                    value={live.counters.accepted}
                    classes="bg-sky-50 border-sky-200 text-sky-700"
                    Icon={ClipboardList}
                  />
                  <StatCard
                    label={DETAILS.attendedStat}
                    value={live.counters.checkedIn}
                    classes="bg-emerald-50 border-emerald-200 text-emerald-700"
                    Icon={BadgeCheck}
                  />
                  <StatCard
                    label={DETAILS.absentStat}
                    value={live.counters.notArrived}
                    classes="bg-amber-50 border-amber-200 text-amber-700"
                    Icon={Clock3}
                  />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="space-y-2">
                    <h3 className="text-xs font-black text-slate-800">
                      {DETAILS.attendeesTitle} ({formatNumber(attendedList.length)})
                    </h3>
                    {attendedList.length === 0 ? (
                      <p className="text-[11px] font-bold text-slate-500 rounded-2xl bg-slate-50/80 border border-slate-100 px-4 py-3 text-center">
                        {DETAILS.attendeesEmpty}
                      </p>
                    ) : (
                      <CompactVolunteerList
                        items={attendedList}
                        expanded={attendeesExpanded}
                        onToggleExpanded={() => setAttendeesExpanded((value) => !value)}
                        testId="details-attendees-list"
                        tone="plain"
                        renderMeta={(application) => (
                          <div className="shrink-0 text-left">
                            <p className="text-[11px] font-bold text-slate-600">
                              {AR.opportunities.completeCheckedInAtLabel}:{' '}
                              {application.checkedInAt
                                ? formatDateTimeAr(application.checkedInAt)
                                : '—'}
                            </p>
                            {(application.hoursGranted ?? 0) > 0 && (
                              <p className="text-[11px] font-black text-emerald-600 mt-0.5">
                                {DETAILS.creditedHoursLabel}:{' '}
                                {formatNumber(application.hoursGranted ?? 0)}{' '}
                                {AR.common.hourUnit}
                              </p>
                            )}
                          </div>
                        )}
                      />
                    )}
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-black text-slate-800">
                      {DETAILS.absentTitle} ({formatNumber(absentList.length)})
                    </h3>
                    {absentList.length === 0 ? (
                      <p className="text-[11px] font-bold text-slate-500 rounded-2xl bg-slate-50/80 border border-slate-100 px-4 py-3 text-center">
                        {DETAILS.absentEmpty}
                      </p>
                    ) : (
                      <CompactVolunteerList
                        items={absentList}
                        expanded={absentExpanded}
                        onToggleExpanded={() => setAbsentExpanded((value) => !value)}
                        testId="details-absent-list"
                        tone="amber"
                        renderMeta={(application) => (
                          <AbsenceBadge count={application.absenceCount ?? 0} />
                        )}
                      />
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-1 pt-1 border-t border-slate-100 text-[11px] font-bold text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="w-3.5 h-3.5 text-mnu-500" />
                    {DETAILS.opportunityHoursLabel.replace(
                      '{hours}',
                      formatNumber(opportunity.hours)
                    )}
                  </span>
                  {totalCredited > 0 && (
                    <span>
                      {DETAILS.totalCreditedLabel.replace(
                        '{hours}',
                        formatNumber(totalCredited)
                      )}
                    </span>
                  )}
                </div>
              </section>
            ) : (
              <section className="glass-card rounded-3xl p-6 sm:p-8 space-y-4">
                <h2 className="flex items-center gap-2 text-sm font-black text-slate-800">
                  <ClipboardList className="w-5 h-5 text-mnu-500" />
                  {DETAILS.summaryTitle}
                </h2>
                {opportunity.status === 'cancelled' ? (
                  <p className="text-xs font-semibold text-slate-500 leading-relaxed">
                    {DETAILS.cancelledNote}
                  </p>
                ) : opportunity.phase === 'upcoming' ||
                  opportunity.phase === 'registration_closed' ? (
                  <p className="text-xs font-semibold text-slate-500 leading-relaxed">
                    {DETAILS.notStartedNote}
                  </p>
                ) : null}
                {summaryCounts && activeApplications && activeApplications.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ['pending', summaryCounts.pending],
                        ['accepted', summaryCounts.accepted],
                        ['waitlisted', summaryCounts.waitlisted],
                        ['rejected', summaryCounts.rejected],
                      ] as const
                    )
                      .filter(([, count]) => count > 0)
                      .map(([status, count]) => (
                        <span
                          key={status}
                          className="inline-flex items-center px-3 py-1.5 rounded-full bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700"
                        >
                          {DETAILS.statusCountLine
                            .replace('{status}', AR.opportunities.applicationStatuses[status])
                            .replace('{count}', formatNumber(count))}
                        </span>
                      ))}
                  </div>
                ) : (
                  <p className="text-[11px] font-bold text-slate-500">{DETAILS.summaryEmpty}</p>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
