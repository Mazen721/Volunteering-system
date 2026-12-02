import type { AuthUser, Opportunity } from '../types';

/**
 * Whether the signed-in staff user manages this opportunity: admins manage
 * everything; a dean manages only opportunities of his own faculty that he
 * created himself. Everyone else gets the read-only view. Mirrors the
 * server-side scoping the endpoints enforce.
 */
export function canManageOpportunity(opportunity: Opportunity, user: AuthUser): boolean {
  if (user.role === 'admin') {
    return true;
  }
  return (
    user.role === 'dean' &&
    opportunity.faculty !== null &&
    opportunity.faculty === user.faculty &&
    opportunity.createdBy === user.id
  );
}

/** Whether the opportunity's lifecycle is closed (completed or cancelled). */
export function isClosedOpportunity(opportunity: Opportunity): boolean {
  return opportunity.status === 'completed' || opportunity.status === 'cancelled';
}
