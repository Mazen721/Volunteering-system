import { AR } from '../constants/ar';
import { CATEGORIES } from '../constants/enums';
import type { Opportunity } from '../types';
import { formatNumber } from './format';

/**
 * State-aware presentation logic for the staff opportunities management page.
 *
 * The classification follows the opportunity's server-computed `phase` — the
 * app-wide convention (see utils/opportunityPhase.ts): the phase IS the date
 * rules evaluated server-side (upcoming ⟺ before the registration deadline,
 * in_progress ⟺ startAt ≤ now ≤ endAt, ended ⟺ past endAt). Deriving the
 * card line from status + phase therefore states exactly what the owner's
 * correction demands: an ended opportunity never advertises remaining seats
 * or a registration deadline, because those only exist while registration is
 * genuinely open.
 */

export interface OpportunityTotals {
  accepted: number;
  total: number;
  remaining: number;
}

/** Seat totals across every volunteer category. */
export function opportunityTotals(
  opportunity: Pick<Opportunity, 'slots' | 'acceptedCounts'>
): OpportunityTotals {
  let accepted = 0;
  let total = 0;
  for (const category of CATEGORIES) {
    accepted += opportunity.acceptedCounts[category] ?? 0;
    total += opportunity.slots[category] ?? 0;
  }
  return { accepted, total, remaining: Math.max(0, total - accepted) };
}

/**
 * «متبقّي …» with correct Arabic pluralization for مقعد:
 * 1 → مقعد واحد, 2 → مقعدان, 3–10 → مقاعد, 11+ → مقعداً.
 */
export function formatRemainingSeats(remaining: number): string {
  if (remaining === 1) {
    return AR.opportunities.remainingOne;
  }
  if (remaining === 2) {
    return AR.opportunities.remainingTwo;
  }
  if (remaining >= 3 && remaining <= 10) {
    return AR.opportunities.remainingFew.replace('{count}', formatNumber(remaining));
  }
  return AR.opportunities.remainingMany.replace('{count}', formatNumber(remaining));
}

export type OpportunityStateKind =
  | 'draft'
  | 'open'
  | 'full'
  | 'registration_closed'
  | 'live'
  | 'ended'
  | 'completed'
  | 'cancelled';

export interface OpportunityStateInfo {
  kind: OpportunityStateKind;
  /** Belongs to the «الأرشيف» tab: completed, cancelled, or past its end. */
  isArchived: boolean;
  /** Published and inside its start–end window right now. */
  isLive: boolean;
  /** The gold registration-deadline line renders only while registration is open. */
  showDeadline: boolean;
  /** The one info line shown on the manage card face. */
  text: string;
  tone: 'emerald' | 'rose' | 'amber' | 'slate';
}

/** Whether the opportunity belongs to the archive tab. */
export function isArchivedOpportunity(
  opportunity: Pick<Opportunity, 'status' | 'phase'>
): boolean {
  return (
    opportunity.status === 'completed' ||
    opportunity.status === 'cancelled' ||
    opportunity.phase === 'ended'
  );
}

function acceptedLine(opportunity: Opportunity): string {
  const { accepted, total } = opportunityTotals(opportunity);
  return AR.opportunities.acceptedLine
    .replace('{accepted}', formatNumber(accepted))
    .replace('{total}', formatNumber(total));
}

/**
 * The single state-aware info line for a manage card. Remaining-seats wording
 * and the deadline exist ONLY in the `open` state; ended/cancelled/completed
 * cards state their final accepted/total numbers and nothing else.
 */
export function getOpportunityStateLine(opportunity: Opportunity): OpportunityStateInfo {
  const totals = opportunityTotals(opportunity);
  const accepted = acceptedLine(opportunity);

  if (opportunity.status === 'cancelled') {
    return {
      kind: 'cancelled',
      isArchived: true,
      isLive: false,
      showDeadline: false,
      text: accepted,
      tone: 'slate',
    };
  }
  if (opportunity.status === 'completed' || opportunity.phase === 'ended') {
    return {
      kind: opportunity.status === 'completed' ? 'completed' : 'ended',
      isArchived: true,
      isLive: false,
      showDeadline: false,
      text: accepted,
      tone: 'slate',
    };
  }
  if (opportunity.status === 'draft') {
    return {
      kind: 'draft',
      isArchived: false,
      isLive: false,
      showDeadline: false,
      text: accepted,
      tone: 'slate',
    };
  }
  // Published from here on.
  if (opportunity.phase === 'in_progress') {
    return {
      kind: 'live',
      isArchived: false,
      isLive: true,
      showDeadline: false,
      text: accepted,
      tone: 'slate',
    };
  }
  if (opportunity.phase === 'registration_closed') {
    return {
      kind: 'registration_closed',
      isArchived: false,
      isLive: false,
      showDeadline: false,
      text: `${AR.opportunities.registrationClosedLabel} • ${accepted}`,
      tone: 'amber',
    };
  }
  if (totals.total > 0 && totals.remaining === 0) {
    return {
      kind: 'full',
      isArchived: false,
      isLive: false,
      showDeadline: false,
      text: AR.studentPortal.board.fullBadge,
      tone: 'rose',
    };
  }
  return {
    kind: 'open',
    isArchived: false,
    isLive: false,
    showDeadline: true,
    text:
      totals.total > 0
        ? `${accepted} • ${formatRemainingSeats(totals.remaining)}`
        : accepted,
    tone: 'emerald',
  };
}

// ── Manage list selection: tabs + search + sorting ─────────────────────────

export type ManageTab = 'current' | 'archive';

export type ManageSortKey = 'newest' | 'oldest' | 'soonest' | 'farthest';

export const MANAGE_SORT_KEYS: readonly ManageSortKey[] = [
  'newest',
  'oldest',
  'soonest',
  'farthest',
];

const SORT_COMPARATORS: Record<ManageSortKey, (a: Opportunity, b: Opportunity) => number> = {
  newest: (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  oldest: (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  soonest: (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
  farthest: (a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime(),
};

/** Returns a sorted copy; the input list is never mutated. */
export function sortManageOpportunities(
  opportunities: readonly Opportunity[],
  sort: ManageSortKey
): Opportunity[] {
  return [...opportunities].sort(SORT_COMPARATORS[sort]);
}

export interface ManageListSelection {
  tab: ManageTab;
  search: string;
  sort: ManageSortKey;
}

/**
 * The visible manage list: the active tab's opportunities (current vs
 * archive), narrowed by the search text (title / location name / address),
 * ordered by the chosen sort. Tab counts are computed by the page from the
 * unfiltered list so they stay truthful while searching.
 */
export function selectManageOpportunities(
  opportunities: readonly Opportunity[],
  selection: ManageListSelection
): Opportunity[] {
  const term = selection.search.trim().toLowerCase();
  const inTab = opportunities.filter(
    (opportunity) => isArchivedOpportunity(opportunity) === (selection.tab === 'archive')
  );
  const searched = term
    ? inTab.filter(
        (opportunity) =>
          opportunity.title.toLowerCase().includes(term) ||
          opportunity.location.name.toLowerCase().includes(term) ||
          opportunity.location.address.toLowerCase().includes(term)
      )
    : inTab;
  return sortManageOpportunities(searched, selection.sort);
}

/**
 * The id of the newest-created opportunity in the current tab — the card
 * that carries the gold ring + «جديدة» chip so a just-created opportunity is
 * immediately visible instead of getting lost in the list.
 */
export function newestCurrentOpportunityId(
  opportunities: readonly Opportunity[]
): string | null {
  let newest: Opportunity | null = null;
  for (const opportunity of opportunities) {
    if (isArchivedOpportunity(opportunity)) {
      continue;
    }
    if (!newest || new Date(opportunity.createdAt).getTime() > new Date(newest.createdAt).getTime()) {
      newest = opportunity;
    }
  }
  return newest?._id ?? null;
}
