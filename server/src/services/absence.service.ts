import mongoose from 'mongoose';
import { Application } from '../models/Application.js';
import type { ApplicationLean } from '../models/Application.js';
import { Notification } from '../models/Notification.js';
import { Opportunity } from '../models/Opportunity.js';
import type { OpportunityLean } from '../models/Opportunity.js';
import { User } from '../models/User.js';
import type { UserLean } from '../models/User.js';
import { AppError } from '../utils/errors.js';
import {
  ACTIVE_APPLICATION_STATUSES,
  cancelApplicationAsWithdrawn,
} from './application.service.js';
import { serializeUser } from './auth.service.js';
import type { PublicUser } from './auth.service.js';

/** Recorded absences at which an account is suspended from applying. */
export const ABSENCE_SUSPENSION_THRESHOLD = 3;

export interface RecordAbsenceResult {
  absenceCount: number;
  suspended: boolean;
  newlySuspended: boolean;
}

function buildAbsenceRecordedNotification(
  userId: mongoose.Types.ObjectId,
  opportunity: OpportunityLean,
  absenceCount: number
): Record<string, unknown> {
  return {
    user: userId,
    type: 'absence_recorded' as const,
    title: 'إنذار غياب',
    body:
      `تم تسجيل غيابك عن فرصة «${opportunity.title}». ` +
      `عدد مرات غيابك ${absenceCount} من ${ABSENCE_SUSPENSION_THRESHOLD} — ` +
      'عند الوصول إلى 3 مرات غياب سيتم إيقاف إمكانية التقديم على الأنشطة التطوعية',
    link: `/opportunities/${opportunity._id.toString()}`,
    opportunity: opportunity._id,
  };
}

function buildSuspensionNotification(
  userId: mongoose.Types.ObjectId,
  opportunity: OpportunityLean
): Record<string, unknown> {
  return {
    user: userId,
    type: 'activities_suspended' as const,
    title: 'إيقاف التقديم على الأنشطة',
    body: 'تم إيقاف إمكانية تقديمك على الأنشطة التطوعية بسبب تكرار الغياب (3 مرات). برجاء مراجعة إدارة الأنشطة لإعادة التفعيل',
    link: '/me/profile',
    opportunity: opportunity._id,
  };
}

/**
 * Cancels every ACTIVE application the user holds on opportunities that
 * have not ended yet — pending, waitlisted and accepted alike — exactly as
 * if the user withdrew each one (freed accepted seats promote the next
 * waitlisted applicant through the shared withdraw machinery). Applications
 * on already-ended opportunities are history and stay untouched.
 */
async function cancelActiveApplicationsOnOpenOpportunities(
  userId: mongoose.Types.ObjectId
): Promise<void> {
  const activeApplications = await Application.find({
    user: userId,
    status: { $in: [...ACTIVE_APPLICATION_STATUSES] },
  }).lean<ApplicationLean[]>();

  if (activeApplications.length === 0) {
    return;
  }

  const now = new Date();
  const opportunityIds = [...new Set(activeApplications.map((app) => app.opportunity.toString()))];
  const openOpportunities = await Opportunity.find({
    _id: { $in: opportunityIds.map((id) => new mongoose.Types.ObjectId(id)) },
    endAt: { $gt: now },
  })
    .select('_id')
    .lean<{ _id: mongoose.Types.ObjectId }[]>();
  const openIds = new Set(openOpportunities.map((opportunity) => opportunity._id.toString()));

  for (const application of activeApplications) {
    if (openIds.has(application.opportunity.toString())) {
      await cancelApplicationAsWithdrawn(application);
    }
  }
}

/**
 * Records one absence for a user (called by opportunity completion for every
 * accepted no-show) and enforces the discipline ladder automatically:
 *  - every recorded absence warns the user with his running total;
 *  - reaching the threshold suspends the account (flag + lifetime
 *    suspensions counter), notifies the suspension, and cancels all of his
 *    active applications on not-yet-ended opportunities;
 *  - an absence recorded while ALREADY suspended (an opportunity that had
 *    ended before the suspension but is completed afterwards) only grows
 *    the counter — no second suspension, no duplicate notifications.
 * Neither counter is ever reset anywhere: lifting clears only the flag.
 */
export async function recordAbsence(
  userId: mongoose.Types.ObjectId,
  opportunity: OpportunityLean
): Promise<RecordAbsenceResult | null> {
  const updated = await User.findByIdAndUpdate(
    userId,
    { $inc: { absenceCount: 1 } },
    { returnDocument: 'after' }
  )
    .select('-passwordHash')
    .lean<UserLean>();

  if (!updated) {
    return null;
  }

  const absenceCount = updated.absenceCount ?? 0;

  if (updated.activitiesSuspended) {
    return { absenceCount, suspended: true, newlySuspended: false };
  }

  if (absenceCount < ABSENCE_SUSPENSION_THRESHOLD) {
    await Notification.create(buildAbsenceRecordedNotification(userId, opportunity, absenceCount));
    return { absenceCount, suspended: false, newlySuspended: false };
  }

  // Conditional flip: only the caller that actually turns the flag on owns
  // the notifications and the application sweep, so a concurrent completion
  // can never double-suspend or double-count the suspension.
  const suspendedUser = await User.findOneAndUpdate(
    { _id: userId, activitiesSuspended: false },
    {
      $set: { activitiesSuspended: true, activitiesSuspendedAt: new Date() },
      $inc: { suspensionsCount: 1 },
    },
    { returnDocument: 'after' }
  )
    .select('-passwordHash')
    .lean<UserLean>();

  if (!suspendedUser) {
    return { absenceCount, suspended: true, newlySuspended: false };
  }

  await Notification.create(buildAbsenceRecordedNotification(userId, opportunity, absenceCount));
  await Notification.create(buildSuspensionNotification(userId, opportunity));
  await cancelActiveApplicationsOnOpenOpportunities(userId);

  return { absenceCount, suspended: true, newlySuspended: true };
}

/**
 * Lifts an activities suspension (admin only — the route enforces the
 * role). Clears ONLY the flag: absenceCount and suspensionsCount are never
 * reset, so the very next recorded absence re-suspends the account through
 * recordAbsence. The user is notified of the reactivation.
 */
export async function liftActivitiesSuspension(
  targetUserId: string
): Promise<{ user: PublicUser }> {
  if (!mongoose.isValidObjectId(targetUserId)) {
    throw new AppError(400, 'معرف المستخدم غير صالح');
  }

  const targetUser = await User.findById(targetUserId).select('-passwordHash').lean<UserLean>();
  if (!targetUser) {
    throw new AppError(404, 'المستخدم غير موجود');
  }
  if (!targetUser.activitiesSuspended) {
    throw new AppError(409, 'الحساب غير موقوف من الأنشطة حالياً');
  }

  const updated = await User.findByIdAndUpdate(
    targetUser._id,
    { $set: { activitiesSuspended: false, activitiesSuspendedAt: null } },
    { returnDocument: 'after', runValidators: true }
  )
    .select('-passwordHash')
    .lean<UserLean>();

  if (!updated) {
    throw new AppError(404, 'المستخدم غير موجود');
  }

  await Notification.create({
    user: updated._id,
    type: 'activities_reactivated',
    title: 'إعادة تفعيل التقديم على الأنشطة',
    body: 'تمت إعادة تفعيل إمكانية تقديمك على الأنشطة التطوعية',
    link: '/opportunities',
    opportunity: null,
  });

  return { user: serializeUser(updated) };
}
