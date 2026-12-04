import type { Types } from 'mongoose';
import type { ActivityStatus, Faculty, VolunteerCategory } from '../constants/enums.js';
import { ACTIVITY_STATUSES, CATEGORY_LABELS } from '../constants/enums.js';
import type { ScopeFilter } from '../middleware/auth.js';
import { Activity } from '../models/Activity.js';
import type { ActivityLean } from '../models/Activity.js';
import { Application } from '../models/Application.js';
import { User } from '../models/User.js';
import type { VolunteerFilter, VolunteerLean } from '../models/Volunteer.js';
import { Volunteer } from '../models/Volunteer.js';
import type { VolunteerInput, VolunteerUpdateInput } from '../validators/volunteer.schema.js';
import { AppError } from '../utils/errors.js';
import { signedUserPhotoPath } from '../utils/photoToken.js';
import {
  buildVolunteerFilter,
  escapeRegex,
  findVolunteerOrThrow,
  getCertificateHours,
} from '../utils/volunteerLookup.js';
import type { VolunteerStatsRow } from './stats.service.js';
import { computeVolunteerStatsRows } from './stats.service.js';

export interface VolunteerListQuery {
  search?: string;
  category?: string;
  faculty?: string;
  eligibility?: string;
  activityStatus?: string;
  /** '1' restricts the list to volunteers whose account is activities-suspended. */
  suspended?: string;
  page?: string | number;
  limit?: string | number;
}

export interface VolunteerWithLabel extends VolunteerStatsRow {
  categoryLabel: string;
  linkedUserId?: string | null;
  photoUrl?: string | null;
  /** Signed native-<img> render URLs (photo-loading fix). */
  avatarSrc?: string | null;
  avatarThumbSrc?: string | null;
  hasPhoto?: boolean;
  photoVersion?: number;
  /** Absence discipline, read from the linked student account (0/false without one). */
  absenceCount?: number;
  activitiesSuspended?: boolean;
  suspensionsCount?: number;
}

export interface VolunteerListResult {
  volunteers: VolunteerWithLabel[];
  total: number;
  page: number;
  pages: number;
  certificateHours: number;
  /** How many student accounts in scope are currently activities-suspended. */
  suspendedCount: number;
}

export interface VolunteerProfileResult {
  volunteer: VolunteerWithLabel;
  activities: ActivityLean[];
  certificateHours: number;
}

function buildVolunteerMatchFilter(
  { search, category, faculty }: Pick<VolunteerListQuery, 'search' | 'category' | 'faculty'>,
  scope: ScopeFilter = {}
): VolunteerFilter {
  const filter: VolunteerFilter = {};
  if (category) {
    filter.category = category as VolunteerCategory;
  }
  const effectiveFaculty = scope.faculty ?? (faculty as Faculty | undefined);
  if (effectiveFaculty) {
    filter.faculty = effectiveFaculty;
  }
  if (search?.trim()) {
    const pattern = new RegExp(escapeRegex(search.trim()), 'i');
    filter.$or = [{ volunteerId: pattern }, { fullName: pattern }, { faculty: pattern }];
  }
  return filter;
}

function attachCategoryLabels(volunteers: VolunteerStatsRow[]): VolunteerWithLabel[] {
  return volunteers.map((volunteer) => ({
    ...volunteer,
    categoryLabel: CATEGORY_LABELS[volunteer.category],
  }));
}

export interface LinkedStudentAccount {
  userId: string;
  hasPhoto: boolean;
  photoVersion: number;
  absenceCount: number;
  activitiesSuspended: boolean;
  suspensionsCount: number;
}

/**
 * Resolves each volunteer's linked student account in ONE batched query,
 * including the photo presence flag + version (003, data-model §4.2) and
 * the absence-discipline state — the photo bytes are never projected here.
 */
async function fetchLinkedStudentAccounts(
  volunteerIds: Types.ObjectId[]
): Promise<Map<string, LinkedStudentAccount>> {
  if (volunteerIds.length === 0) {
    return new Map();
  }
  const users = await User.find({ volunteer: { $in: volunteerIds }, role: 'student' })
    .select('_id volunteer hasPhoto photoVersion absenceCount activitiesSuspended suspensionsCount')
    .lean<
      {
        _id: Types.ObjectId;
        volunteer: Types.ObjectId | null;
        hasPhoto: boolean;
        photoVersion: number;
        absenceCount?: number;
        activitiesSuspended?: boolean;
        suspensionsCount?: number;
      }[]
    >();

  const userByVolunteerId = new Map<string, LinkedStudentAccount>();
  for (const user of users) {
    if (user.volunteer) {
      userByVolunteerId.set(user.volunteer.toString(), {
        userId: user._id.toString(),
        hasPhoto: user.hasPhoto ?? false,
        photoVersion: user.photoVersion ?? 0,
        absenceCount: user.absenceCount ?? 0,
        activitiesSuspended: user.activitiesSuspended ?? false,
        suspensionsCount: user.suspensionsCount ?? 0,
      });
    }
  }
  return userByVolunteerId;
}

function linkedAbsenceFields(linked: LinkedStudentAccount | undefined): {
  absenceCount: number;
  activitiesSuspended: boolean;
  suspensionsCount: number;
} {
  return {
    absenceCount: linked?.absenceCount ?? 0,
    activitiesSuspended: linked?.activitiesSuspended ?? false,
    suspensionsCount: linked?.suspensionsCount ?? 0,
  };
}

function linkedPhotoFields(linked: LinkedStudentAccount | undefined): {
  photoUrl: string | null;
  avatarSrc: string | null;
  avatarThumbSrc: string | null;
  hasPhoto: boolean;
  photoVersion: number;
} {
  const hasPhoto = linked?.hasPhoto ?? false;
  const photoVersion = linked?.photoVersion ?? 0;
  return {
    photoUrl: linked && hasPhoto ? `/api/users/${linked.userId}/photo?v=${photoVersion}` : null,
    avatarSrc: linked && hasPhoto ? signedUserPhotoPath(linked.userId, photoVersion) : null,
    avatarThumbSrc:
      linked && hasPhoto ? signedUserPhotoPath(linked.userId, photoVersion, true) : null,
    hasPhoto,
    photoVersion,
  };
}

export async function listAllVolunteersWithStats(
  scope: ScopeFilter = {}
): Promise<VolunteerWithLabel[]> {
  const certificateHours = await getCertificateHours();
  const matchFilter: VolunteerFilter = scope.faculty ? { faculty: scope.faculty } : {};
  const rows = (await computeVolunteerStatsRows(matchFilter, certificateHours)).sort(
    (left, right) =>
      right.approvedHours - left.approvedHours || left.volunteerId.localeCompare(right.volunteerId)
  );
  return attachCategoryLabels(rows);
}

export async function listVolunteers(
  query: VolunteerListQuery = {},
  scope: ScopeFilter = {}
): Promise<VolunteerListResult> {
  if (
    query.activityStatus &&
    !(ACTIVITY_STATUSES as readonly string[]).includes(query.activityStatus)
  ) {
    throw new AppError(400, 'حالة الاعتماد غير صالحة');
  }

  const page = Math.max(Number(query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 100);
  const certificateHours = await getCertificateHours();
  const matchStage = buildVolunteerMatchFilter(query, scope);

  // Group-first rows (see computeVolunteerStatsRows): the eligibility
  // filter, the approved-hours sort, and the page window are applied to the
  // assembled rows — the same set, order, and total the $facet pipeline
  // produced, without joining the whole Activities collection per volunteer.
  let rows = await computeVolunteerStatsRows(
    matchStage,
    certificateHours,
    query.activityStatus as ActivityStatus | undefined
  );
  if (query.eligibility === 'eligible') {
    rows = rows.filter((row) => row.eligible);
  } else if (query.eligibility === 'in_progress') {
    rows = rows.filter((row) => !row.eligible);
  }

  // Absence-discipline filter + chip count. Suspension lives on the linked
  // student account, so the suspended set is resolved from User and
  // intersected with the (already faculty-scoped) rows.
  const suspendedScope: Record<string, unknown> = {
    role: 'student',
    activitiesSuspended: true,
  };
  if (scope.faculty) {
    suspendedScope.faculty = scope.faculty;
  }
  const [suspendedCount, suspendedUsers] = await Promise.all([
    User.countDocuments(suspendedScope),
    query.suspended === '1' || query.suspended === 'true'
      ? User.find(suspendedScope).select('volunteer').lean<{ volunteer: Types.ObjectId | null }[]>()
      : Promise.resolve(null),
  ]);
  if (suspendedUsers) {
    const suspendedVolunteerIds = new Set(
      suspendedUsers
        .map((entry) => entry.volunteer?.toString())
        .filter((id): id is string => Boolean(id))
    );
    rows = rows.filter((row) => suspendedVolunteerIds.has(row._id.toString()));
  }

  rows.sort(
    (left, right) =>
      right.approvedHours - left.approvedHours || left.volunteerId.localeCompare(right.volunteerId)
  );

  const total = rows.length;
  const pageItems = rows.slice((page - 1) * limit, page * limit);
  const linkedUsers = await fetchLinkedStudentAccounts(pageItems.map((item) => item._id));
  const volunteers = attachCategoryLabels(pageItems).map((volunteer) => {
    const linked = linkedUsers.get(volunteer._id.toString());
    return {
      ...volunteer,
      linkedUserId: linked?.userId ?? null,
      ...linkedPhotoFields(linked),
      ...linkedAbsenceFields(linked),
    };
  });

  return {
    volunteers,
    total,
    page,
    pages: Math.ceil(total / limit) || 1,
    certificateHours,
    suspendedCount,
  };
}

export async function getVolunteerProfile(
  identifier: string,
  scope: ScopeFilter = {}
): Promise<VolunteerProfileResult> {
  const volunteerDoc = await findVolunteerOrThrow(identifier, scope);
  const certificateHours = await getCertificateHours();

  const [[aggregated], activities, linkedUsers] = await Promise.all([
    computeVolunteerStatsRows({ _id: volunteerDoc._id }, certificateHours),
    Activity.find({ volunteer: volunteerDoc._id })
      .sort({ date: -1, createdAt: -1 })
      .lean<ActivityLean[]>(),
    fetchLinkedStudentAccounts([volunteerDoc._id]),
  ]);

  if (!aggregated) {
    throw new AppError(404, 'المتطوع غير موجود');
  }

  const linked = linkedUsers.get(volunteerDoc._id.toString());
  return {
    volunteer: {
      ...aggregated,
      categoryLabel: CATEGORY_LABELS[aggregated.category],
      linkedUserId: linked?.userId ?? null,
      ...linkedPhotoFields(linked),
      ...linkedAbsenceFields(linked),
    },
    activities,
    certificateHours,
  };
}

export async function createVolunteer(
  payload: VolunteerInput,
  scope: ScopeFilter = {}
): Promise<VolunteerLean> {
  const effectivePayload: VolunteerInput = scope.faculty
    ? { ...payload, faculty: scope.faculty }
    : payload;
  const created = await Volunteer.create(effectivePayload);
  return created.toObject<VolunteerLean>();
}

export async function updateVolunteer(
  identifier: string,
  payload: VolunteerUpdateInput,
  scope: ScopeFilter = {}
): Promise<VolunteerLean> {
  const effectivePayload: VolunteerUpdateInput = scope.faculty
    ? { ...payload, faculty: scope.faculty }
    : payload;
  const updated = await Volunteer.findOneAndUpdate(
    buildVolunteerFilter(identifier, scope),
    { $set: effectivePayload },
    { returnDocument: 'after', runValidators: true }
  ).lean<VolunteerLean>();

  if (!updated) {
    throw new AppError(404, 'المتطوع غير موجود');
  }
  return updated;
}

export async function deleteVolunteer(
  identifier: string,
  scope: ScopeFilter = {}
): Promise<{ message: string }> {
  const volunteer = await findVolunteerOrThrow(identifier, scope);
  const hasActivities = await Activity.exists({ volunteer: volunteer._id });
  if (hasActivities) {
    throw new AppError(409, 'لا يمكن حذف متطوع لديه أنشطة مسجلة، يرجى حذف أنشطته أولاً');
  }

  const hasApplications = await Application.exists({ volunteer: volunteer._id });
  if (hasApplications) {
    throw new AppError(409, 'لا يمكن حذف متطوع لديه طلبات تطوع مسجلة، يرجى مراجعة طلباته أولاً');
  }

  const hasLinkedUser = await User.exists({ volunteer: volunteer._id });
  if (hasLinkedUser) {
    throw new AppError(
      409,
      'لا يمكن حذف متطوع مرتبط بحساب مستخدم، يرجى مراجعة الحساب المرتبط أولاً'
    );
  }

  await Volunteer.deleteOne({ _id: volunteer._id });
  return { message: 'تم حذف المتطوع بنجاح' };
}
