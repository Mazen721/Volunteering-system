import mongoose from 'mongoose';
import type { PartnershipRequestStatus } from '../constants/enums.js';
import { Notification } from '../models/Notification.js';
import { PartnershipRequest } from '../models/PartnershipRequest.js';
import type { PartnershipRequestLean } from '../models/PartnershipRequest.js';
import { User } from '../models/User.js';
import { cairoLocalToUtc, getCairoDateTimeParts } from '../utils/cairoTime.js';
import { AppError } from '../utils/errors.js';
import type { PublicUser } from './auth.service.js';
import { createOpportunity } from './opportunity.service.js';
import type {
  PartnershipCreateInput,
  PartnershipUpdateInput,
} from '../validators/partnership.schema.js';

export const PARTNERSHIP_NOT_FOUND_MESSAGE = 'طلب الشراكة غير موجود';

export const PARTNERSHIP_RECEIVED_MESSAGE = 'تم استلام طلبك بنجاح';

export interface PartnershipListResult {
  requests: PartnershipRequestLean[];
  total: number;
}

export interface PartnershipConvertResult {
  request: PartnershipRequestLean;
  opportunityId: string;
}

/** Student-category capacity used when a request names no volunteer count. */
const CONVERT_DEFAULT_STUDENT_SLOTS = 20;

/** Converted drafts start at 10:00 Cairo time and run for three hours. */
const CONVERT_START_HOUR = 10;
const CONVERT_DURATION_HOURS = 3;

function assertValidPartnershipId(id: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(404, PARTNERSHIP_NOT_FOUND_MESSAGE);
  }
}

async function findPartnershipRequest(id: string): Promise<PartnershipRequestLean> {
  assertValidPartnershipId(id);
  const request = await PartnershipRequest.findById(id).lean<PartnershipRequestLean>();
  if (!request) {
    throw new AppError(404, PARTNERSHIP_NOT_FOUND_MESSAGE);
  }
  return request;
}

/**
 * Stores a public submission and notifies every admin in-app. The public
 * response never echoes the stored document (and never internalNotes).
 */
export async function submitPartnershipRequest(
  input: PartnershipCreateInput
): Promise<PartnershipRequestLean> {
  const created = await PartnershipRequest.create({
    orgName: input.orgName,
    orgType: input.orgType,
    contactName: input.contactName,
    phone: input.phone,
    email: input.email ?? '',
    activityTitle: input.activityTitle,
    activityDescription: input.activityDescription,
    location: input.location,
    proposedDate: input.proposedDate,
    volunteersNeeded: input.volunteersNeeded ?? null,
    supportTypes: input.supportTypes,
    notes: input.notes ?? '',
    status: 'new',
    internalNotes: '',
    convertedOpportunityId: null,
  });

  const admins = await User.find({ role: 'admin' }).select('_id').lean();
  if (admins.length > 0) {
    await Notification.insertMany(
      admins.map((admin) => ({
        user: admin._id,
        type: 'partnership_request' as const,
        title: `طلب شراكة جديد من ${created.orgName}`,
        body: `وصل طلب شراكة جديد لنشاط «${created.activityTitle}». راجع صفحة طلبات الشراكة لمراجعة التفاصيل والتواصل مع الجهة.`,
        link: '/partnership-requests',
        opportunity: null,
      }))
    );
  }

  const request = await PartnershipRequest.findById(created._id).lean<PartnershipRequestLean>();
  if (!request) {
    throw new AppError(404, PARTNERSHIP_NOT_FOUND_MESSAGE);
  }
  return request;
}

/** Admin list, newest first, with an optional status filter. */
export async function listPartnershipRequests(
  status?: PartnershipRequestStatus
): Promise<PartnershipListResult> {
  const filter = status ? { status } : {};
  const requests = await PartnershipRequest.find(filter)
    .sort({ createdAt: -1 })
    .lean<PartnershipRequestLean[]>();
  return { requests, total: requests.length };
}

/** One request for the admin detail page. */
export async function getPartnershipRequest(id: string): Promise<PartnershipRequestLean> {
  return findPartnershipRequest(id);
}

/** Admin review update: status and/or internal notes only. */
export async function updatePartnershipRequest(
  id: string,
  patch: PartnershipUpdateInput
): Promise<PartnershipRequestLean> {
  await findPartnershipRequest(id);
  const update: Partial<Pick<PartnershipRequestLean, 'status' | 'internalNotes'>> = {};
  if (patch.status !== undefined) {
    update.status = patch.status;
  }
  if (patch.internalNotes !== undefined) {
    update.internalNotes = patch.internalNotes;
  }
  const updated = await PartnershipRequest.findByIdAndUpdate(
    id,
    { $set: update },
    { returnDocument: 'after', runValidators: true }
  ).lean<PartnershipRequestLean>();
  if (!updated) {
    throw new AppError(404, PARTNERSHIP_NOT_FOUND_MESSAGE);
  }
  return updated;
}

/** Hard-deletes a request (admin decision; there is no public trace to keep). */
export async function deletePartnershipRequest(id: string): Promise<void> {
  await findPartnershipRequest(id);
  await PartnershipRequest.findByIdAndDelete(id);
}

/**
 * Converts an accepted-for-review request into a DRAFT opportunity prefilled
 * from the submission, so the admin only reviews and publishes it. The draft
 * starts at 10:00 Cairo on the proposed date and runs three hours; the
 * requested volunteer count becomes the student-category capacity. A second
 * conversion is refused with 409 — the request keeps pointing at the first
 * draft it created.
 */
export async function convertPartnershipRequest(
  id: string,
  user: PublicUser
): Promise<PartnershipConvertResult> {
  const request = await findPartnershipRequest(id);
  if (request.convertedOpportunityId) {
    throw new AppError(409, 'تم تحويل هذا الطلب إلى فرصة تطوعية من قبل');
  }

  const proposedParts = getCairoDateTimeParts(new Date(request.proposedDate));
  const startAt = cairoLocalToUtc({
    ...proposedParts,
    hour: CONVERT_START_HOUR,
    minute: 0,
    second: 0,
  });
  const endAt = new Date(startAt.getTime() + CONVERT_DURATION_HOURS * 3_600_000);

  const opportunity = await createOpportunity(
    {
      title: request.activityTitle,
      description: request.activityDescription,
      requirements: '',
      fields: ['charity_community'],
      activityType: 'شراكات',
      location: { name: request.location, address: request.location, mapUrl: undefined },
      startAt,
      endAt,
      registrationDeadline: startAt,
      hours: CONVERT_DURATION_HOURS,
      contactName: request.contactName,
      contactPhone: request.phone,
      contactEmail: request.email || user.email,
      faculty: null,
      slots: {
        student:
          request.volunteersNeeded && request.volunteersNeeded > 0
            ? request.volunteersNeeded
            : CONVERT_DEFAULT_STUDENT_SLOTS,
        academic: 0,
        admin: 0,
      },
      approvalMode: 'manual',
    },
    user
  );

  const updated = await PartnershipRequest.findByIdAndUpdate(
    request._id,
    {
      $set: {
        convertedOpportunityId: opportunity._id,
        status: 'accepted',
      },
    },
    { returnDocument: 'after', runValidators: true }
  ).lean<PartnershipRequestLean>();
  if (!updated) {
    throw new AppError(404, PARTNERSHIP_NOT_FOUND_MESSAGE);
  }

  return { request: updated, opportunityId: opportunity._id.toString() };
}
