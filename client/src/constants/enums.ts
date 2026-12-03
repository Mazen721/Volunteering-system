export const FACULTIES = [
  'كلية الطب البشري',
  'كلية طب الأسنان',
  'كلية الصيدلة',
  'كلية الهندسة',
  'كلية تكنولوجيا العلوم الصحية',
  'كلية الاقتصاد والعلوم الإدارية',
  'كلية التمريض',
] as const;

export type Faculty = (typeof FACULTIES)[number];

export const CATEGORIES = ['student', 'academic', 'admin'] as const;

export type VolunteerCategory = (typeof CATEGORIES)[number];

export const ACTIVITY_TYPES = [
  'قافلة',
  'مبادرة',
  'ندوة',
  'حملة توعية',
  'ورشة عمل',
  'دورة تدريبية',
  'مؤتمر مجتمعي',
  'زيارة ميدانية',
  'برنامج تأهيلي',
  'شراكات',
] as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const ACTIVITY_STATUSES = ['approved', 'pending', 'rejected'] as const;

export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export const USER_ROLES = ['admin', 'dean', 'student'] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ['pending', 'active', 'rejected', 'disabled'] as const;

export type UserStatus = (typeof USER_STATUSES)[number];

export const OPPORTUNITY_STATUSES = ['draft', 'published', 'cancelled', 'completed'] as const;

export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

export const OPPORTUNITY_PHASES = [
  'upcoming',
  'registration_closed',
  'in_progress',
  'ended',
] as const;

export type OpportunityPhase = (typeof OPPORTUNITY_PHASES)[number];

export const APPROVAL_MODES = ['auto', 'manual'] as const;

export type ApprovalMode = (typeof APPROVAL_MODES)[number];

export const APPLICATION_STATUSES = [
  'pending',
  'accepted',
  'waitlisted',
  'rejected',
  'cancelled',
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const INTEREST_KEYS = [
  'medical',
  'agriculture_environment',
  'education',
  'charity_community',
  'technology',
  'sports',
  'arts_culture',
  'awareness_campaigns',
  'event_organizing',
] as const;

export type InterestKey = (typeof INTEREST_KEYS)[number];

/** Mirrors NEWS_FETCH_ERROR_CODES in server/src/constants/enums.ts (002-news-section). */
export const NEWS_FETCH_ERROR_CODES = [
  'NOT_FACEBOOK',
  'FETCH_BLOCKED',
  'NO_DATA',
  'TIMEOUT',
  'NETWORK_ERROR',
] as const;

export type NewsFetchErrorCode = (typeof NEWS_FETCH_ERROR_CODES)[number];

/** Mirrors NEWS_FETCH_WARNING_CODES in server/src/constants/enums.ts (002-news-section). */
export const NEWS_FETCH_WARNING_CODES = [
  'PHOTO_MISSING',
  'DATE_MISSING',
  'PHOTO_TOO_LARGE',
  'PHOTO_INVALID',
  'TITLE_MISSING',
  'BODY_MISSING',
  'TITLE_TRUNCATED',
] as const;

export type NewsFetchWarningCode = (typeof NEWS_FETCH_WARNING_CODES)[number];

/** Client timeout for fetch-preview calls — above the server's 15s deadline. */
export const NEWS_FETCH_CLIENT_TIMEOUT_MS = 20_000;

/** Mirrors PARTNERSHIP_ORG_TYPES in server/src/constants/enums.ts («طلبات الشراكة»). */
export const PARTNERSHIP_ORG_TYPES = [
  'charity',
  'company',
  'initiative',
  'government',
  'other',
] as const;

export type PartnershipOrgType = (typeof PARTNERSHIP_ORG_TYPES)[number];

/** Mirrors PARTNERSHIP_SUPPORT_TYPES in server/src/constants/enums.ts. */
export const PARTNERSHIP_SUPPORT_TYPES = ['adoption', 'volunteers', 'logistics'] as const;

export type PartnershipSupportType = (typeof PARTNERSHIP_SUPPORT_TYPES)[number];

/** Mirrors PARTNERSHIP_REQUEST_STATUSES in server/src/constants/enums.ts. */
export const PARTNERSHIP_REQUEST_STATUSES = ['new', 'contacted', 'accepted', 'rejected'] as const;

export type PartnershipRequestStatus = (typeof PARTNERSHIP_REQUEST_STATUSES)[number];
