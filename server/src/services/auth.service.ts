import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Faculty, InterestKey, UserRole, UserStatus } from '../constants/enums.js';
import type { RegistrationSnapshot, UserLean } from '../models/User.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/errors.js';
import { signedUserPhotoPath } from '../utils/photoToken.js';
import type { DemoLoginInput, LoginInput, UpdateProfileInput } from '../validators/auth.schema.js';

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  faculty: Faculty | null;
  volunteer: string | null;
  interests: InterestKey[];
  registration: RegistrationSnapshot | null;
  rejectionReason: string | null;
  lastLoginAt: string | null;
  photoUrl: string | null;
  /**
   * Signed render URLs (photo-loading fix): native <img> src values whose
   * `?t=` capability token binds the current photoVersion. Null without a
   * photo. avatarThumbSrc is the 128px derivative for small surfaces.
   */
  avatarSrc: string | null;
  avatarThumbSrc: string | null;
  hasPhoto: boolean;
  photoVersion: number;
  photoRemovedNoticeAt: string | null;
  /** Absence discipline: cumulative recorded absences (never reset). */
  absenceCount: number;
  /** True while the account is barred from applying to activities. */
  activitiesSuspended: boolean;
  /** How many times this account has ever been suspended (never reset). */
  suspensionsCount: number;
}

export interface AdminCompatIdentity {
  id: string;
  email: string;
}

export interface LoginResult {
  token: string;
  user: PublicUser;
  admin?: AdminCompatIdentity;
}

/**
 * Serializes a User document into a safe public representation without passwordHash.
 */
export function serializeUser(user: UserLean): PublicUser {
  // Photo fields are derived from the maintained flag + version counter —
  // serializeUser never selects the select:false photo bytes (003, C6).
  const hasPhoto = user.hasPhoto ?? false;
  const photoVersion = user.photoVersion ?? 0;
  return {
    id: user._id.toString(),
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    status: user.status,
    faculty: user.faculty ?? null,
    volunteer: user.volunteer ? user.volunteer.toString() : null,
    interests: user.interests ?? [],
    registration: user.registration ?? null,
    rejectionReason: user.rejectionReason ?? null,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    photoUrl: hasPhoto ? `/api/users/${user._id.toString()}/photo?v=${photoVersion}` : null,
    avatarSrc: hasPhoto ? signedUserPhotoPath(user._id.toString(), photoVersion) : null,
    avatarThumbSrc: hasPhoto ? signedUserPhotoPath(user._id.toString(), photoVersion, true) : null,
    hasPhoto,
    photoVersion,
    photoRemovedNoticeAt: user.photoRemovedNoticeAt
      ? user.photoRemovedNoticeAt.toISOString()
      : null,
    absenceCount: user.absenceCount ?? 0,
    activitiesSuspended: user.activitiesSuspended ?? false,
    suspensionsCount: user.suspensionsCount ?? 0,
  };
}

/**
 * Returns the legacy v1 admin summary only when the authenticated user has the admin role.
 */
export function buildAdminCompat(user: PublicUser): AdminCompatIdentity | undefined {
  return user.role === 'admin' ? { id: user.id, email: user.email } : undefined;
}

/**
 * Signs a role-scoped authentication JWT for a serialized user. The `tv`
 * claim binds the token to the user's current tokenVersion (audit B2):
 * bumping the version (password change/reset, disable) revokes the token
 * at the auth middleware even though its 7-day expiry has not elapsed.
 */
export function signAuthToken(user: PublicUser, jwtSecret: string, tokenVersion = 0): string {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email, tv: tokenVersion },
    jwtSecret,
    {
      expiresIn: '7d',
    }
  );
}

/**
 * Stamps lastLoginAt and issues the standard login payload for an already-verified user.
 */
async function issueLoginResult(user: UserLean, jwtSecret: string): Promise<LoginResult> {
  const now = new Date();
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: now } });

  const serialized = serializeUser({ ...user, lastLoginAt: now });
  const token = signAuthToken(serialized, jwtSecret, user.tokenVersion ?? 0);
  const admin = buildAdminCompat(serialized);

  return admin ? { token, user: serialized, admin } : { token, user: serialized };
}

/**
 * Authenticates a user by email and password, updates lastLoginAt, and issues a role-scoped JWT.
 */
export async function loginWithCredentials(
  credentials: LoginInput,
  jwtSecret: string
): Promise<LoginResult> {
  const email = credentials.email.toLowerCase();
  const user = await User.findOne({ email }).lean<UserLean>();
  if (!user) {
    throw new AppError(401, 'بيانات الدخول غير صحيحة');
  }

  const passwordMatches = await bcrypt.compare(credentials.password, user.passwordHash);
  if (!passwordMatches) {
    throw new AppError(401, 'بيانات الدخول غير صحيحة');
  }

  if (user.status === 'disabled') {
    throw new AppError(403, 'تم تعطيل الحساب');
  }

  return issueLoginResult(user, jwtSecret);
}

/** Seeded showcase accounts offered by the one-click demo login, one per role. */
export const DEMO_LOGIN_EMAILS: Record<DemoLoginInput['account'], string> = {
  admin: 'admin@mnu.edu.eg',
  dean: 'medicine.dean@mnu.edu.eg',
  student: 'ahmed.student@mnu.edu.eg',
};

/**
 * Demo login is an explicit opt-in for showcases: it stays off unless the
 * deployment sets ENABLE_DEMO_LOGIN=true, and should be turned off afterwards.
 */
export function isDemoLoginEnabled(): boolean {
  return process.env.ENABLE_DEMO_LOGIN === 'true';
}

/**
 * Issues a session for one of the seeded demo accounts without a password.
 * Only reachable when demo login is enabled (the route enforces the flag).
 */
export async function loginWithDemoAccount(
  account: DemoLoginInput['account'],
  jwtSecret: string
): Promise<LoginResult> {
  const user = await User.findOne({ email: DEMO_LOGIN_EMAILS[account] }).lean<UserLean>();
  if (!user) {
    throw new AppError(404, 'الحساب التجريبي غير موجود');
  }

  if (user.status === 'disabled') {
    throw new AppError(403, 'تم تعطيل الحساب');
  }

  return issueLoginResult(user, jwtSecret);
}

/**
 * Updates the authenticated user's interests and/or password after verifying the current password.
 */
export async function updateOwnProfile(
  userId: string,
  input: UpdateProfileInput
): Promise<PublicUser> {
  const updates: Record<string, unknown> = {};

  if (input.interests !== undefined) {
    updates.interests = input.interests;
  }

  if (input.newPassword) {
    const current = await User.findById(userId).select('passwordHash').lean<UserLean>();
    if (!current) {
      throw new AppError(401, 'جلسة الدخول غير صالحة أو منتهية');
    }

    const passwordMatches = await bcrypt.compare(input.currentPassword ?? '', current.passwordHash);
    if (!passwordMatches) {
      throw new AppError(400, 'كلمة المرور الحالية غير صحيحة');
    }

    updates.passwordHash = await bcrypt.hash(input.newPassword, 10);
  }

  const updated = await User.findByIdAndUpdate(
    userId,
    {
      $set: updates,
      // B2: changing the password revokes every other existing session.
      ...(input.newPassword ? { $inc: { tokenVersion: 1 } } : {}),
    },
    { returnDocument: 'after', runValidators: true }
  )
    .select('-passwordHash')
    .lean<UserLean>();

  if (!updated) {
    throw new AppError(401, 'جلسة الدخول غير صالحة أو منتهية');
  }

  return serializeUser(updated);
}
