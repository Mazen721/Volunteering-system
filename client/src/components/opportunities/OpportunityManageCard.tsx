import { Link } from 'react-router-dom';
import {
  BadgeCheck,
  CalendarDays,
  Clock3,
  Eye,
  MapPin,
  Pencil,
  Radio,
  RefreshCw,
  Send,
  Users,
  XCircle,
} from 'lucide-react';
import { AR } from '../../constants/ar';
import type { OpportunityPhase, OpportunityStatus } from '../../constants/enums';
import type { Opportunity } from '../../types';
import { resolveOpportunityCover } from '../../utils/covers';
import { formatDateTimeAr, formatNumber } from '../../utils/format';
import { isClosedOpportunity } from '../../utils/opportunityAccess';
import { getOpportunityStateLine } from '../../utils/opportunityStateLine';

const STATUS_STYLES: Record<OpportunityStatus, string> = {
  draft: 'bg-slate-100/95 text-slate-700 border-slate-200',
  published: 'bg-emerald-50/95 text-emerald-700 border-emerald-200',
  cancelled: 'bg-rose-50/95 text-rose-700 border-rose-200',
  completed: 'bg-mnu-50/95 text-mnu-700 border-mnu-200',
};

const PHASE_STYLES: Record<OpportunityPhase, string> = {
  upcoming: 'bg-sky-50/95 text-sky-700 border-sky-200',
  registration_closed: 'bg-amber-50/95 text-amber-700 border-amber-200',
  in_progress: 'bg-emerald-50/95 text-emerald-700 border-emerald-200',
  ended: 'bg-slate-100/95 text-slate-600 border-slate-200',
};

const STATE_TONE_STYLES = {
  emerald: 'text-emerald-600',
  rose: 'text-rose-600',
  amber: 'text-amber-600',
  slate: 'text-slate-500',
} as const;

const ACTION_BUTTON_CLASSES =
  'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition cursor-pointer disabled:opacity-60';

interface OpportunityManageCardProps {
  opportunity: Opportunity;
  manageable: boolean;
  busy: boolean;
  isNewest: boolean;
  onApplicants: (opportunity: Opportunity) => void;
  onPublish: (opportunity: Opportunity) => void;
  onCancel: (opportunity: Opportunity) => void;
  onComplete: (opportunity: Opportunity) => void;
}

/**
 * One opportunity on the staff management page: the lean student-style card
 * (cover, chips, title, schedule, ONE state-aware info line) carrying the
 * same real management actions the old table row had. The state line comes
 * from getOpportunityStateLine, so an archived card states its final numbers
 * only — never remaining seats or a deadline.
 */
export function OpportunityManageCard({
  opportunity,
  manageable,
  busy,
  isNewest,
  onApplicants,
  onPublish,
  onCancel,
  onComplete,
}: OpportunityManageCardProps) {
  const state = getOpportunityStateLine(opportunity);
  const isClosed = isClosedOpportunity(opportunity);
  const detailsPath = `/opportunities/manage/${encodeURIComponent(opportunity._id)}`;

  return (
    <article
      data-testid="manage-opportunity-card"
      className={`glass-card rounded-3xl overflow-hidden flex flex-col ${
        isNewest ? 'ring-2 ring-mnu-gold shadow-[0_12px_30px_-12px_rgba(212,175,55,0.55)]' : ''
      }`}
    >
      <div className="relative shrink-0">
        <img
          src={resolveOpportunityCover(opportunity)}
          alt=""
          loading="lazy"
          className={`w-full h-40 object-cover ${state.isArchived ? 'saturate-[.55]' : ''}`}
        />
        <div className="absolute top-3 inset-x-3 flex items-start justify-between gap-2">
          <span
            className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold border shadow-sm ${STATUS_STYLES[opportunity.status]}`}
          >
            {AR.opportunities.statuses[opportunity.status]}
          </span>
          {state.isLive ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-black shadow">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
              </span>
              {AR.opportunities.liveNowBadge}
            </span>
          ) : state.isArchived ? (
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-600/90 text-white text-[11px] font-bold shadow-sm">
              {AR.opportunities.endedBadge}
            </span>
          ) : (
            <span
              className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold border shadow-sm ${PHASE_STYLES[opportunity.phase]}`}
            >
              {AR.opportunities.phases[opportunity.phase]}
            </span>
          )}
        </div>
        {isNewest && (
          <span className="absolute bottom-3 start-3 inline-flex items-center px-2.5 py-1 rounded-full bg-mnu-gold text-[#231a00] text-[11px] font-black shadow">
            {AR.opportunities.newBadge}
          </span>
        )}
      </div>

      <div className="p-5 flex flex-col gap-3 flex-1">
        <div className="space-y-1 text-center">
          <h3 className="text-[15px] font-black text-slate-800 leading-snug">
            {opportunity.title}
          </h3>
          <p className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-slate-500">
            <MapPin className="w-3.5 h-3.5 text-mnu-500 shrink-0" />
            <span>{opportunity.location.name}</span>
            <span className="text-slate-300">•</span>
            <span>{opportunity.faculty ?? AR.opportunities.allFaculties}</span>
          </p>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed line-clamp-2 text-center">
          {opportunity.description}
        </p>

        <div className="space-y-1.5 text-xs font-semibold text-slate-600">
          <p className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="w-3.5 h-3.5 text-mnu-500" />
              {AR.opportunities.startsLabel}: {formatDateTimeAr(opportunity.startAt)}
            </span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              <Clock3 className="w-3.5 h-3.5 text-mnu-500" />
              {formatNumber(opportunity.hours)} {AR.common.hourUnit}
            </span>
          </p>
          <p className="flex items-center gap-1.5">
            <CalendarDays className="w-3.5 h-3.5 text-mnu-500" />
            {AR.opportunities.endsLabel}: {formatDateTimeAr(opportunity.endAt)}
          </p>
        </div>

        <p
          data-testid="manage-card-state-line"
          className={`flex items-center justify-center gap-1.5 text-xs font-black ${STATE_TONE_STYLES[state.tone]}`}
        >
          <Users className="w-4 h-4 shrink-0" />
          {state.text}
        </p>

        {state.showDeadline && (
          <p className="text-center text-[11px] font-bold text-amber-700">
            {AR.opportunities.deadlineLine.replace(
              '{date}',
              formatDateTimeAr(opportunity.registrationDeadline)
            )}
          </p>
        )}

        <div className="mt-auto pt-3 border-t border-slate-100 flex flex-wrap items-center justify-center gap-1.5">
          <Link
            to={detailsPath}
            title={manageable ? undefined : AR.opportunities.notOwnerNote}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-mnu-500 hover:bg-mnu-600 text-white text-[11px] font-bold transition"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{AR.opportunities.detailsBtn}</span>
          </Link>

          <button
            type="button"
            onClick={() => onApplicants(opportunity)}
            className={`${ACTION_BUTTON_CLASSES} bg-white hover:bg-mnu-500 text-slate-700 hover:text-white border-slate-200`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>{AR.opportunities.applicantsBtn}</span>
          </button>

          {manageable && state.isLive && (
            <Link
              to={`/opportunities/${encodeURIComponent(opportunity._id)}/live`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-[11px] font-bold transition"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>{AR.opportunities.liveBtn}</span>
            </Link>
          )}

          {manageable && (
            <Link
              to={`/opportunities/${encodeURIComponent(opportunity._id)}/edit`}
              className={`${ACTION_BUTTON_CLASSES} bg-slate-50 hover:bg-slate-600 text-slate-700 hover:text-white border-slate-200`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{AR.opportunities.editBtn}</span>
            </Link>
          )}

          {manageable && opportunity.status === 'published' && opportunity.phase === 'ended' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onComplete(opportunity)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#c9a227] hover:bg-[#b28e1f] text-[#04143b] border border-[#c9a227] text-[11px] font-black transition cursor-pointer disabled:opacity-60 shadow-sm shadow-[#c9a227]/30"
            >
              <BadgeCheck className="w-3.5 h-3.5" />
              <span>{AR.opportunities.completeBtn}</span>
            </button>
          )}

          {manageable && opportunity.status === 'draft' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onPublish(opportunity)}
              className={`${ACTION_BUTTON_CLASSES} bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border-emerald-200`}
            >
              {busy ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{AR.opportunities.publishBtn}</span>
            </button>
          )}

          {manageable && !isClosed && opportunity.phase !== 'ended' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onCancel(opportunity)}
              className={`${ACTION_BUTTON_CLASSES} bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border-rose-200`}
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>{AR.opportunities.cancelBtn}</span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
