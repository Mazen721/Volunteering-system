import mongoose from 'mongoose';
import type { ApplicationStatus, VolunteerCategory } from '../constants/enums.js';
import { Application } from '../models/Application.js';
import type { ApplicationLean } from '../models/Application.js';
import { Notification } from '../models/Notification.js';
import { Opportunity } from '../models/Opportunity.js';
import type { OpportunityLean } from '../models/Opportunity.js';
import { Volunteer } from '../models/Volunteer.js';
import type { VolunteerLean } from '../models/Volunteer.js';
import type {
  ApplicationApplyInput,
  ApplicationDecisionStatus,
} from '../validators/application.schema.js';
import { AppError, isDuplicateKeyError } from '../utils/errors.js';
import type { PublicUser } from './auth.service.js';
import type { OpportunityDTO } from './opportunity.service.js';
import {
  applyCoverPathsToListDtos,
  assertCanManageOpportunity,
  decorateOpportunity,
} from './opportunity.service.js';

export const ACTIVE_APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  'pending',
  'accepted',
  'waitlisted',
];

function assertValidApplicationId(id: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(404, 'طلب التطوع غير موجود');
  }
}

export interface ApplicationWithOpportunityLean extends Omit<ApplicationLean, 'opportunity'> {
  opportunity: OpportunityLean;
}

export interface StudentApplicationDTO extends Omit<ApplicationLean, 'opportunity'> {
  opportunity: OpportunityDTO;
}

/**
 * Finds the volunteer record linked to the authenticated student account, or null when
 * none exists yet. A pending registration has no record by design: it is created and
 * linked only when the registration is approved.
 */
export async function findStudentVolunteer(user: PublicUser): Promise<VolunteerLean | null> {
  if (!user.volunteer || !mongoose.isValidObjectId(user.volunteer)) {
    return null;
  }
  return Volunteer.findById(user.volunteer).lean<VolunteerLean>();
}

/**
 * Resolves the volunteer record linked to the authenticated student account.
 */
export async function resolveStudentVolunteer(user: PublicUser): Promise<VolunteerLean> {
  const volunteer = await findStudentVolunteer(user);
  if (!volunteer) {
    throw new AppError(409, 'حسابك غير مرتبط بسجل متطوع، يرجى التواصل مع عميد الكلية');
  }
  return volunteer;
}

/**
 * Atomically claims one category slot on a published opportunity.
 */
async function tryClaimSlot(
  opportunityId: mongoose.Types.ObjectId,
  category: VolunteerCategory
): Promise<boolean> {
  const claimed = await Opportunity.findOneAndUpdate(
    {
      _id: opportunityId,
      status: 'published',
      $expr: { $lt: [`$acceptedCounts.${category}`, `$slots.${category}`] },
    },
    { $inc: { [`acceptedCounts.${category}`]: 1 } },
    { returnDocument: 'after' }
  ).lean<OpportunityLean>();

  return Boolean(claimed);
}

/**
 * Releases one accepted category slot without ever allowing a negative counter.
 */
async function releaseSlot(
  opportunityId: mongoose.Types.ObjectId,
  category: VolunteerCategory
): Promise<void> {
  await Opportunity.updateOne(
    { _id: opportunityId, [`acceptedCounts.${category}`]: { $gt: 0 } },
    { $inc: { [`acceptedCounts.${category}`]: -1 } }
  );
}

/**
 * Promotes the earliest waitlisted applicant of a category into an available
 * slot and notifies them. Shared by every path that frees an accepted slot
 * before the opportunity starts (student withdrawal, staff rejection): the
 * audit's M2 gap was that only withdrawal promoted, so a staff rejection
 * silently wasted the freed seat.
 */
async function promoteNextWaitlisted(
  opportunity: OpportunityLean,
  category: VolunteerCategory
): Promise<ApplicationLean | null> {
  const claimed = await tryClaimSlot(opportunity._id, category);
  if (!claimed) {
    return null;
  }

  let promoted: ApplicationLean | null;
  try {
    promoted = await Application.findOneAndUpdate(
      { opportunity: opportunity._id, category, status: 'waitlisted' },
      { $set: { status: 'accepted', decidedBy: null, decidedAt: new Date() } },
      { sort: { appliedAt: 1, createdAt: 1 }, returnDocument: 'after' }
    ).lean<ApplicationLean>();
  } catch (error) {
    // M1: a failed promotion update must not leak the claimed slot.
    await releaseSlot(opportunity._id, category);
    throw error;
  }

  if (!promoted) {
    await releaseSlot(opportunity._id, category);
    return null;
  }

  await Notification.create({
    user: promoted.user,
    type: 'waitlist_promoted',
    title: 'تم قبولك في فرصة تطوعية',
    body: `تحرّر مقعد في فئتك وتم قبولك في فرصة «${opportunity.title}» التي كنت على قائمة انتظارها.`,
    link: `/opportunities/${opportunity._id.toString()}`,
    opportunity: opportunity._id,
  });
  return promoted;
}

function buildApplicationState(targetStatus: ApplicationStatus, note: string) {
  return {
    status: targetStatus,
    note,
    appliedAt: new Date(),
    decidedBy: null,
    decidedAt: null,
    attended: false,
    checkedInAt: null,
    hoursGranted: 0,
  };
}

/**
 * Applies an active student to a published opportunity with atomic capacity handling.
 */
export async function applyToOpportunity(
  opportunityId: string,
  payload: ApplicationApplyInput,
  user: PublicUser
): Promise<ApplicationLean> {
  if (user.status !== 'active') {
    throw new AppError(403, 'المشاركة متاحة بعد اعتماد حسابك من إدارة النظام أو عميد كليتك');
  }
  if (user.activitiesSuspended) {
    throw new AppError(
      403,
      'حسابك موقوف من التقديم على الأنشطة بسبب تكرار الغياب — برجاء مراجعة إدارة الأنشطة'
    );
  }
  if (!mongoose.isValidObjectId(opportunityId)) {
    throw new AppError(404, 'الفرصة التطوعية غير موجودة');
  }
  const volunteer = await resolveStudentVolunteer(user);
  const opportunity = await Opportunity.findOne({
    _id: new mongoose.Types.ObjectId(opportunityId),
    status: 'published',
    $or: [{ faculty: null }, { faculty: volunteer.faculty }],
  }).lean<OpportunityLean>();

  if (!opportunity) {
    throw new AppError(404, 'الفرصة التطوعية غير موجودة');
  }

  const now = new Date();
  if (now.getTime() >= opportunity.registrationDeadline.getTime()) {
    throw new AppError(409, 'انتهت فترة التسجيل على هذه الفرصة');
  }
  if (opportunity.slots[volunteer.category] <= 0) {
    throw new AppError(409, 'لا توجد مقاعد متاحة لفئتك في هذه الفرصة');
  }

  const existing = await Application.findOne({
    opportunity: opportunity._id,
    volunteer: volunteer._id,
  }).lean<ApplicationLean>();

  if (existing && ACTIVE_APPLICATION_STATUSES.includes(existing.status)) {
    throw new AppError(409, 'لديك طلب قائم بالفعل على هذه الفرصة');
  }
  if (existing && existing.status === 'rejected') {
    throw new AppError(409, 'تم رفض طلبك السابق على هذه الفرصة ولا يمكن إعادة التقديم');
  }

  let targetStatus: ApplicationStatus = 'pending';
  if (opportunity.approvalMode === 'auto') {
    const claimed = await tryClaimSlot(opportunity._id, volunteer.category);
    targetStatus = claimed ? 'accepted' : 'waitlisted';
  }

  const state = buildApplicationState(targetStatus, payload.note);

  if (existing) {
    let reactivated: ApplicationLean | null;
    try {
      reactivated = await Application.findOneAndUpdate(
        { _id: existing._id, status: 'cancelled' },
        { $set: state },
        { returnDocument: 'after', runValidators: true }
      ).lean<ApplicationLean>();
    } catch (error) {
      // M1: any failure after the claim — not just a lost race — releases it.
      if (targetStatus === 'accepted') {
        await releaseSlot(opportunity._id, volunteer.category);
      }
      throw error;
    }

    if (!reactivated) {
      if (targetStatus === 'accepted') {
        await releaseSlot(opportunity._id, volunteer.category);
      }
      throw new AppError(409, 'لديك طلب قائم بالفعل على هذه الفرصة');
    }
    return reactivated;
  }

  try {
    const created = await Application.create({
      opportunity: opportunity._id,
      volunteer: volunteer._id,
      user: new mongoose.Types.ObjectId(user.id),
      faculty: volunteer.faculty,
      category: volunteer.category,
      ...state,
    });
    return created.toObject<ApplicationLean>();
  } catch (error) {
    // M1: the claimed slot is released on EVERY create failure. Previously
    // only the duplicate-key path released it, so a validation/driver error
    // after a successful claim leaked the seat permanently.
    if (targetStatus === 'accepted') {
      await releaseSlot(opportunity._id, volunteer.category);
    }
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'لديك طلب قائم بالفعل على هذه الفرصة');
    }
    throw error;
  }
}

/**
 * Withdraws a student's application before the event start, releasing and promoting slots.
 */
export async function withdrawApplication(
  opportunityId: string,
  user: PublicUser
): Promise<ApplicationLean> {
  if (!mongoose.isValidObjectId(opportunityId)) {
    throw new AppError(404, 'الفرصة التطوعية غير موجودة');
  }
  const opportunityObjectId = new mongoose.Types.ObjectId(opportunityId);

  const opportunity = await Opportunity.findById(opportunityObjectId).lean<OpportunityLean>();
  if (!opportunity) {
    throw new AppError(404, 'الفرصة التطوعية غير موجودة');
  }

  const application = await Application.findOne({
    opportunity: opportunityObjectId,
    user: new mongoose.Types.ObjectId(user.id),
  }).lean<ApplicationLean>();
  if (!application) {
    throw new AppError(404, 'لا يوجد طلب تطوع على هذه الفرصة');
  }
  if (application.status === 'cancelled') {
    throw new AppError(409, 'تم سحب هذا الطلب مسبقاً');
  }

  const now = new Date();
  if (now.getTime() >= opportunity.startAt.getTime()) {
    throw new AppError(409, 'لا يمكن سحب الطلب بعد بدء الفرصة');
  }

  const updated = await Application.findOneAndUpdate(
    { _id: application._id, status: application.status },
    { $set: { status: 'cancelled', decidedAt: now } },
    { returnDocument: 'after', runValidators: true }
  ).lean<ApplicationLean>();

  if (!updated) {
    throw new AppError(409, 'تم سحب هذا الطلب مسبقاً');
  }

  const wasAccepted = application.status === 'accepted';
  if (wasAccepted) {
    await releaseSlot(opportunity._id, application.category);
    if (opportunity.approvalMode === 'auto' && now.getTime() < opportunity.startAt.getTime()) {
      await promoteNextWaitlisted(opportunity, application.category);
    }
  }

  return updated;
}

/**
 * Cancels one active application exactly as if its owner withdrew: the row
 * lands on the same 'cancelled' status «طلباتي» already renders as withdrawn,
 * an accepted seat is released, and the next waitlisted applicant is promoted
 * under the same conditions as a student withdrawal (auto-approval mode,
 * before the opportunity starts). Used by the absence-discipline suspension,
 * which sweeps every active application on not-yet-ended opportunities.
 * Returns false when the application was no longer active.
 */
export async function cancelApplicationAsWithdrawn(application: ApplicationLean): Promise<boolean> {
  if (!ACTIVE_APPLICATION_STATUSES.includes(application.status)) {
    return false;
  }

  const opportunity = await Opportunity.findById(application.opportunity).lean<OpportunityLean>();
  if (!opportunity) {
    return false;
  }

  const now = new Date();
  const updated = await Application.findOneAndUpdate(
    { _id: application._id, status: application.status },
    { $set: { status: 'cancelled', decidedAt: now } },
    { returnDocument: 'after', runValidators: true }
  ).lean<ApplicationLean>();

  if (!updated) {
    return false;
  }

  if (application.status === 'accepted') {
    await releaseSlot(opportunity._id, application.category);
    if (opportunity.approvalMode === 'auto' && now.getTime() < opportunity.startAt.getTime()) {
      await promoteNextWaitlisted(opportunity, application.category);
    }
  }

  return true;
}

/**
 * Accepts, rejects, or waitlists an applicant while keeping accepted counters consistent.
 */
export async function updateApplicationStatus(
  applicationId: string,
  nextStatus: ApplicationDecisionStatus,
  user: PublicUser
): Promise<ApplicationLean> {
  assertValidApplicationId(applicationId);
  const application = await Application.findById(applicationId).lean<ApplicationLean>();
  if (!application) {
    throw new AppError(404, 'طلب التطوع غير موجود');
  }

  const opportunity = await Opportunity.findById(application.opportunity).lean<OpportunityLean>();
  if (!opportunity) {
    throw new AppError(404, 'الفرصة التطوعية غير موجودة');
  }
  assertCanManageOpportunity(opportunity, user);

  if (opportunity.status === 'completed' || opportunity.status === 'cancelled') {
    throw new AppError(409, 'لا يمكن تعديل طلبات فرصة مكتملة أو ملغاة');
  }
  if (application.status === 'cancelled') {
    throw new AppError(409, 'لا يمكن تعديل طلب تم سحبه');
  }
  if (application.status === nextStatus) {
    return application;
  }

  const wasAccepted = application.status === 'accepted';
  const willBeAccepted = nextStatus === 'accepted';

  if (willBeAccepted) {
    const claimed = await tryClaimSlot(opportunity._id, application.category);
    if (!claimed) {
      throw new AppError(409, 'اكتمل العدد المخصص لفئة المتطوع في هذه الفرصة');
    }
  }

  let updated: ApplicationLean | null;
  try {
    updated = await Application.findOneAndUpdate(
      { _id: application._id, status: application.status },
      {
        $set: {
          status: nextStatus,
          decidedBy: new mongoose.Types.ObjectId(user.id),
          decidedAt: new Date(),
        },
      },
      { returnDocument: 'after', runValidators: true }
    ).lean<ApplicationLean>();
  } catch (error) {
    // M1: a thrown update after a successful claim releases the claim too.
    if (willBeAccepted) {
      await releaseSlot(opportunity._id, application.category);
    }
    throw error;
  }

  if (!updated) {
    if (willBeAccepted) {
      await releaseSlot(opportunity._id, application.category);
    }
    throw new AppError(409, 'تم تحديث حالة الطلب بالفعل، يرجى إعادة تحميل القائمة');
  }

  if (wasAccepted && !willBeAccepted) {
    await releaseSlot(opportunity._id, application.category);
    // M2: a staff rejection of an accepted applicant frees the seat exactly
    // like a withdrawal does, so the next waitlisted applicant is promoted
    // under the same conditions the withdraw path uses (auto-approval mode,
    // before the opportunity starts). Moving an accepted applicant to the
    // waitlist instead is a deliberate staff ordering decision and does not
    // auto-promote (the demoted applicant could otherwise bounce straight
    // back into the seat).
    if (
      nextStatus === 'rejected' &&
      opportunity.approvalMode === 'auto' &&
      new Date().getTime() < opportunity.startAt.getTime()
    ) {
      await promoteNextWaitlisted(opportunity, application.category);
    }
  }

  return updated;
}

/**
 * Lists every application submitted by the authenticated student with its decorated opportunity.
 */
export async function listStudentApplications(user: PublicUser): Promise<StudentApplicationDTO[]> {
  const applications = await Application.find({
    user: new mongoose.Types.ObjectId(user.id),
  })
    .sort({ appliedAt: -1, createdAt: -1 })
    // m4: never load the customCover bytes (~1 MB data URL each) into this
    // list at all — applyCoverPathsToListDtos below swaps in the cover
    // route path for the rows that have one, exactly as before.
    .populate({ path: 'opportunity', select: '-customCover' })
    .lean<ApplicationWithOpportunityLean[]>();

  const dtos = applications.map((application) => ({
    ...application,
    opportunity: decorateOpportunity(application.opportunity),
  }));
  // The populated opportunities carry full cover data URLs; in this list
  // context they are replaced with cover route paths like every other list.
  await applyCoverPathsToListDtos(dtos.map((application) => application.opportunity));
  return dtos;
}
