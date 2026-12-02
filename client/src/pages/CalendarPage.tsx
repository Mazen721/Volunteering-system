import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  MapPin,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { apiClient, extractApiErrorMessage } from '../api/client';
import { fetchAllOpportunities } from '../api/opportunities';
import { Navbar } from '../components/Navbar';
import { AR } from '../constants/ar';
import type { OpportunityStatus } from '../constants/enums';
import { useAuth } from '../context/authContext';
import type { Opportunity, StudentApplicationsResponse } from '../types';
import {
  acceptedStudentOpportunities,
  bucketOpportunitiesByDay,
  buildMonthGrid,
  cairoTodayKey,
  formatCairoDateAr,
  formatDayHeadingAr,
  formatMonthTitleAr,
  isMultiDayOpportunity,
  shiftMonth,
  visibleDayEntries,
  CALENDAR_MAX_CHIPS,
  CALENDAR_MAX_DOTS,
  type CalendarChipState,
  type CalendarEntry,
} from '../utils/calendar';
import { resolveOpportunityCover } from '../utils/covers';
import { formatNumber, formatTimeAr } from '../utils/format';
import { getCairoDay } from '../utils/reportPeriodPresets';

const CHIP_STYLES: Record<CalendarChipState, string> = {
  live: 'bg-rose-50 text-rose-700',
  upcoming: 'bg-mnu-50 text-mnu-700',
  draft: 'border border-dashed border-amber-400 bg-amber-50/70 text-amber-700',
  ended: 'bg-slate-100 text-slate-500',
};

const DOT_STYLES: Record<CalendarChipState, string> = {
  live: 'bg-rose-500',
  upcoming: 'bg-mnu-gold',
  draft: 'bg-amber-500',
  ended: 'bg-slate-400',
};

const STATUS_STYLES: Record<OpportunityStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 border-slate-200',
  published: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  cancelled: 'bg-rose-50 text-rose-700 border-rose-200',
  completed: 'bg-mnu-50 text-mnu-700 border-mnu-200',
};

const NAV_BUTTON_CLASSES =
  'inline-flex h-10 items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-mnu-700 shadow-sm transition hover:bg-mnu-50 cursor-pointer';

/**
 * «التقويم» — one month of volunteering, day by day, for every role. Staff
 * (admin/dean) see the opportunities in their scope (the dean's list is
 * faculty-scoped by the API) including drafts; a student sees only the
 * opportunities behind his accepted applications. The grid is a single
 * bordered panel with a navy weekday band, Saturday-first, all days
 * bucketed in Africa/Cairo.
 */
export function CalendarPage() {
  const { user } = useAuth();
  const isStudent = user?.role === 'student';
  const todayKey = cairoTodayKey();
  const [view, setView] = useState(() => {
    const today = getCairoDay(new Date());
    return { year: today.year, month: today.month };
  });
  const [selectedKey, setSelectedKey] = useState<string>(todayKey);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = isStudent
      ? apiClient
          .get<StudentApplicationsResponse>('/applications/me')
          .then((response) => acceptedStudentOpportunities(response.data.applications))
      : fetchAllOpportunities().then((response) => response.opportunities);
    load
      .then((loaded) => {
        if (!cancelled) {
          setOpportunities(loaded);
          setError('');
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
  }, [isStudent, reloadKey]);

  const cells = useMemo(() => buildMonthGrid(view.year, view.month), [view]);
  const buckets = useMemo(() => bucketOpportunitiesByDay(opportunities), [opportunities]);
  const selectedEntries = buckets.get(selectedKey) ?? [];
  const detailPath = (opportunity: Opportunity) =>
    isStudent
      ? `/opportunities/${encodeURIComponent(opportunity._id)}`
      : `/opportunities/manage/${encodeURIComponent(opportunity._id)}`;

  function goToMonth(delta: number) {
    const next = shiftMonth(view.year, view.month, delta);
    setView(next);
    const grid = buildMonthGrid(next.year, next.month);
    if (!grid.some((cell) => cell.key === selectedKey)) {
      const first = grid.find((cell) => cell.inMonth);
      if (first) {
        setSelectedKey(first.key);
      }
    }
  }

  function goToToday() {
    const today = getCairoDay(new Date());
    setView({ year: today.year, month: today.month });
    setSelectedKey(todayKey);
  }

  function handleSelectDay(key: string, inMonth: boolean, day: { year: number; month: number }) {
    setSelectedKey(key);
    if (!inMonth) {
      setView({ year: day.year, month: day.month });
    }
  }

  function handleRetry() {
    setLoading(true);
    setError('');
    setReloadKey((value) => value + 1);
  }

  return (
    <div className="min-h-screen pb-16">
      <Navbar />
      <main className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <header className="space-y-1">
          <h1 className="flex items-center gap-2 text-xl font-black text-slate-800 sm:text-2xl">
            <CalendarDays className="h-6 w-6 text-mnu-gold" />
            {AR.calendar.title}
          </h1>
          <p className="text-xs text-slate-600 sm:text-sm">
            {isStudent ? AR.calendar.subtitleStudent : AR.calendar.subtitleStaff}
          </p>
        </header>

        {loading ? (
          <div className="glass-card flex items-center gap-3 rounded-3xl p-6 text-sm font-bold text-mnu-500">
            <RefreshCw className="h-5 w-5 animate-spin" />
            {AR.calendar.loading}
          </div>
        ) : error ? (
          <div className="glass-card space-y-3 rounded-3xl p-6">
            <p className="flex items-center gap-2 text-sm font-bold text-rose-600">
              <XCircle className="h-5 w-5" />
              {AR.calendar.errorTitle}
            </p>
            <p className="text-sm text-slate-600">{error || AR.calendar.loadError}</p>
            <button type="button" onClick={handleRetry} className={NAV_BUTTON_CLASSES}>
              {AR.common.retry}
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => goToMonth(-1)}
                  aria-label={AR.calendar.prevMonth}
                  className={`${NAV_BUTTON_CLASSES} w-10 px-0`}
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => goToMonth(1)}
                  aria-label={AR.calendar.nextMonth}
                  className={`${NAV_BUTTON_CLASSES} w-10 px-0`}
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button type="button" onClick={goToToday} className={NAV_BUTTON_CLASSES}>
                  {AR.calendar.today}
                </button>
              </div>
              <h2 className="text-lg font-black text-mnu-700 sm:text-xl">
                {formatMonthTitleAr(view.year, view.month)}
              </h2>
            </div>

            <div className="flex flex-col gap-6 lg:flex-row">
              <section className="min-w-0 flex-1">
                <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
                  <div className="grid grid-cols-7 bg-mnu-700">
                    {AR.calendar.weekdays.map((weekday) => (
                      <div
                        key={weekday}
                        className="py-2.5 text-center text-[12px] font-black text-white sm:text-[13px]"
                      >
                        {weekday}
                      </div>
                    ))}
                  </div>
                  <div className="h-[3px] bg-mnu-gold" />
                  <div className="grid grid-cols-7 gap-px bg-slate-200">
                    {cells.map((cell) => {
                      const entries = buckets.get(cell.key) ?? [];
                      const { visible: chips, overflow: chipOverflow } = visibleDayEntries(
                        entries,
                        CALENDAR_MAX_CHIPS
                      );
                      const { visible: dots, overflow: dotOverflow } = visibleDayEntries(
                        entries,
                        CALENDAR_MAX_DOTS
                      );
                      const isToday = cell.key === todayKey;
                      const isSelected = cell.key === selectedKey;
                      const hasLive = entries.some((entry) => entry.state === 'live');
                      return (
                        <button
                          key={cell.key}
                          type="button"
                          data-testid={`calendar-day-${cell.key}`}
                          aria-label={formatDayHeadingAr(cell.key)}
                          aria-pressed={isSelected}
                          onClick={() => handleSelectDay(cell.key, cell.inMonth, cell.day)}
                          className={`flex min-h-[3.6rem] cursor-pointer flex-col bg-white text-start transition hover:bg-mnu-50/60 focus-visible:outline-2 focus-visible:outline-mnu-gold sm:min-h-[7.25rem] ${
                            cell.inMonth ? '' : 'bg-slate-50'
                          } ${isSelected ? 'bg-mnu-50 shadow-[inset_0_0_0_2px_#122f4a]' : ''} ${
                            !isSelected && hasLive ? 'shadow-[inset_0_0_0_2px_#fda4af]' : ''
                          }`}
                        >
                          <span className="flex px-2 pt-1.5">
                            <span
                              className={`ms-auto flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-black sm:text-[13px] ${
                                isToday
                                  ? 'bg-mnu-gold text-mnu-700'
                                  : cell.inMonth
                                    ? 'text-slate-700'
                                    : 'text-slate-300'
                              }`}
                            >
                              {formatNumber(cell.day.day)}
                            </span>
                          </span>
                          <span
                            className={`hidden flex-col gap-1 px-1.5 pb-1.5 sm:flex ${
                              cell.inMonth ? '' : 'opacity-50'
                            }`}
                          >
                            {chips.map((entry) => (
                              <span
                                key={entry.opportunity._id}
                                className={`flex items-center gap-1 rounded-md px-1.5 py-[3px] text-[10px] font-bold leading-tight ${CHIP_STYLES[entry.state]}`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_STYLES[entry.state]}`}
                                />
                                <span className="truncate">{entry.opportunity.title}</span>
                              </span>
                            ))}
                            {chipOverflow > 0 && (
                              <span className="px-1 text-[10px] font-bold text-slate-500">
                                {AR.calendar.moreCount.replace(
                                  '{count}',
                                  formatNumber(chipOverflow)
                                )}
                              </span>
                            )}
                          </span>
                          <span className="flex items-center gap-1 px-2 pb-1.5 sm:hidden">
                            {dots.map((entry) => (
                              <span
                                key={entry.opportunity._id}
                                className={`h-1.5 w-1.5 rounded-full ${DOT_STYLES[entry.state]}`}
                              />
                            ))}
                            {dotOverflow > 0 && (
                              <span className="text-[9px] font-bold text-slate-500">
                                +{formatNumber(dotOverflow)}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11px] font-bold text-slate-500">
                  <LegendItem dotClass="bg-rose-500" label={AR.calendar.legend.live} />
                  <LegendItem dotClass="bg-mnu-gold" label={AR.calendar.legend.upcoming} />
                  {!isStudent && (
                    <LegendItem dotClass="bg-amber-500" label={AR.calendar.legend.draft} />
                  )}
                  <LegendItem dotClass="bg-slate-400" label={AR.calendar.legend.ended} />
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full border-2 border-mnu-gold" />
                    {AR.calendar.legend.today}
                  </span>
                </div>
              </section>

              <aside
                data-testid="calendar-day-panel"
                className="shrink-0 lg:w-[360px]"
              >
                <div className="glass-card rounded-3xl p-4 sm:p-5">
                  <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-black text-mnu-700">
                    {formatDayHeadingAr(selectedKey)}
                    {selectedKey === todayKey && (
                      <span className="rounded-full bg-mnu-gold/25 px-2 py-0.5 text-[11px] font-black text-mnu-700">
                        {AR.calendar.today}
                      </span>
                    )}
                  </h3>
                  <div className="mt-3 space-y-2.5">
                    {selectedEntries.length === 0 ? (
                      <p className="py-4 text-center text-sm font-semibold text-slate-400">
                        {AR.calendar.emptyDay}
                      </p>
                    ) : (
                      selectedEntries.map((entry) => (
                        <DayOpportunityRow
                          key={entry.opportunity._id}
                          entry={entry}
                          to={detailPath(entry.opportunity)}
                        />
                      ))
                    )}
                  </div>
                </div>
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function LegendItem({ dotClass, label }: { dotClass: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full ${dotClass}`} />
      {label}
    </span>
  );
}

function DayOpportunityRow({ entry, to }: { entry: CalendarEntry; to: string }) {
  const { opportunity, state } = entry;
  const multiDay = isMultiDayOpportunity(opportunity);
  return (
    <Link
      to={to}
      className="group flex gap-3 rounded-2xl border border-slate-100 bg-white/70 p-3 transition hover:border-mnu-gold/60 hover:shadow-sm"
    >
      <img
        src={resolveOpportunityCover(opportunity)}
        alt=""
        loading="lazy"
        className="h-16 w-16 shrink-0 rounded-xl object-cover"
      />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex items-start justify-between gap-2">
          <span className="line-clamp-2 text-[13px] font-black leading-snug text-slate-800 group-hover:text-mnu-700">
            {opportunity.title}
          </span>
          {state === 'live' ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-black text-white">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
              </span>
              {AR.opportunities.liveNowBadge}
            </span>
          ) : (
            <span
              className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLES[opportunity.status]}`}
            >
              {AR.opportunities.statuses[opportunity.status]}
            </span>
          )}
        </span>
        <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
          <Clock3 className="h-3.5 w-3.5 shrink-0 text-mnu-gold" />
          {formatTimeAr(opportunity.startAt)} – {formatTimeAr(opportunity.endAt)}
          {multiDay &&
            ` • ${AR.calendar.until.replace('{date}', formatCairoDateAr(opportunity.endAt))}`}
        </span>
        <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-mnu-gold" />
          <span className="truncate">{opportunity.location.name}</span>
        </span>
      </span>
    </Link>
  );
}
