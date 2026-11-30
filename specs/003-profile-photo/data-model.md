# Data Model: Profile Photo (الصورة الشخصية)

**Feature**: `003-profile-photo` | **Date**: 2026-11-30
**Companion docs**: `spec.md` (FR-001…FR-019, Q1-A…Q5-B), `research.md`, `plan.md`,
`contracts/api-contracts.md`

> **No new primary entity.** The photo is one attribute of the existing `User` record — the
> platform's single identity per person — stored in MongoDB as a data URL under the spec's
> Storage & Display Constraint, processed by the shared `sharp` pipeline extracted from feature
> 002 (research §1–§2). Supporting additions: one notice timestamp on `User`, one audit
> collection on the 002 pattern, one value in the Notification type enum, and reference-only
> fields (`photoUrl` / `hasPhoto`) on existing DTOs. No list or session payload ever carries
> image bytes (FR-012).

---

## 1. `User` — field additions (`server/src/models/User.ts`)

| Field | Type | Default | Notes |
|---|---|---|---|
| `photo` | `String`, **`select: false`** | `''` | The stored avatar: a server-produced `data:image/jpeg;base64,…` string (256×256 JPEG, research §2). `''` means "no photo" → initials rendering everywhere. Mongoose validation mirrors `Opportunity.customCover` / `NewsItem.photo`: data-URL pattern + `maxlength: PHOTO_STORED_MAX_LENGTH (200_000)`. Written **only** by `profilePhoto.service.ts` after pipeline processing — never accepted raw from a request into the record. **`select: false` (Goldfish C6)** mirrors the `passwordHash` discipline at the schema level: no unprojected `User` query can silently carry ~45 KB of photo bytes per user. The only explicit `+photo` select sites are enumerated below. |
| `hasPhoto` | `Boolean` | `false` | Maintained presence flag, written by `profilePhoto.service.ts` in the same atomic update as `photo` on every set/remove. This is how every DTO, list batch query, and `serializeUser` learns photo presence **without** loading the bytes (C6): presence is read from this flag, never by projecting `photo`. Invariant: `hasPhoto === (photo !== '')`, maintained by the single writer. |
| `photoVersion` | `Number` | `0` | Monotonic version counter, incremented by 1 on **every** successful photo write (set, own removal, moderation removal) in the same atomic update. It is the version carried by the versioned `photoUrl` (FR-012, Goldfish C1) and the target a moderation removal is issued against (FR-018, Goldfish M1): a removal whose `expectedPhotoVersion` no longer matches fails as a conflict instead of deleting a newer photo. |
| `photoRemovedNoticeAt` | `Date \| null` | `null` | Set by a moderation removal (FR-018); drives the profile-page notice and the header-avatar pending indicator. Cleared **only** by the dismiss endpoint — a later upload does **not** clear it (Goldfish M1/M20: the user must actually see that a removal happened). A repeated moderation removal overwrites it with the newer timestamp (one pending notice per user, by design). Never set by the owner's own removal. |

**Explicit `+photo` select sites (exhaustive — C6).** Exactly two code paths may load the
bytes: (1) the photo-bytes route service (`GET /api/users/:id/photo`), which serves them;
(2) the moderation-removal service, which hashes the current bytes for the audit record's
`removedPhotoHash` (FR-018/M7) inside its conditional update flow. No other query — session,
list, DTO, or export — selects `photo`.

No other `User` field changes. No new indexes (photo lookups are always by the user's own
`_id`, already the primary key; list surfaces batch by `_id: { $in: … }`).

**Migration**: none. All fields have defaults; existing users read as "no photo, no notice,
version 0" and render initials — the pre-feature state — with no backfill.

## 2. `ProfilePhotoAuditRecord` — NEW collection (`server/src/models/ProfilePhotoAuditRecord.ts`)

Mirrors `NewsAuditRecord` (002) field-for-field in shape; a separate collection because the
news record's `itemId` references a `NewsItem`.

| Field | Type | Notes |
|---|---|---|
| `actor` | `{ userId: ObjectId, role: String }` (required) | Who acted — the owner for `set_photo` / `remove_photo`, the admin for `moderate_remove_photo`. |
| `action` | enum `set_photo \| remove_photo \| moderate_remove_photo \| photo_read_bulk_alert` (required, indexed) | `set_photo` covers first upload and replacement alike (FR-002 is one operation). `photo_read_bulk_alert` is the aggregate read-anomaly record of FR-019 (actor = the reader; at most one per user per day; the exact distinct-photo count goes to the structured server log emitted with it — the audit row records that the threshold was crossed, not a per-read trail). |
| `targetUserId` | `ObjectId` (required, indexed) | Whose photo. Equals `actor.userId` except for moderation and the read alert (where it equals the reader). |
| `result` | enum `success \| validation_error \| forbidden \| not_found \| version_conflict \| rate_limited` (required) | Failed attempts (invalid image, identical-to-removed re-upload, non-admin moderation attempt, missing user/photo, stale-version moderation) are recorded at the route layer, exactly as in 002. `version_conflict` = a moderation removal whose `expectedPhotoVersion` no longer matched (M1). |
| `removedPhotoHash` | `String` (optional) | Moderation removals only: the SHA-256 hex of the removed stored data URL. Powers FR-018's identical-reupload rejection — a `set_photo` whose pipeline output hashes to the target's most recent moderation-removed hash is rejected. No image bytes, only the hash. |
| `reason` | `String` (optional) | Moderation removals only: the admin's optional free-text reason, stored verbatim for the audit trail (Goldfish m2). |
| `createdAt` | `Date` (timestamps) | |

No image bytes, no file names, no user names in the record — ids, enums, and the one hash
above only.

## 3. `Notification` — one enum value (`server/src/models/Notification.ts`)

`type` gains **`'profile_photo_removed'`** alongside `'absence_warning'`. A moderation removal
creates one record via `notifyProfilePhotoRemoved(recipientUserId)`:

| Field | Value |
|---|---|
| `user` | the photo's owner |
| `type` | `'profile_photo_removed'` |
| `title` | «تمت إزالة صورتك الشخصية» |
| `body` | Arabic notice that an admin removed the photo and a new one can be uploaded from the profile page |
| `link` | `'/me/profile'` |
| `opportunity` | `null` |

Existing records and the `absence_warning` flow are untouched. (The profile-page banner driven
by `User.photoRemovedNoticeAt` is the channel that reaches dean/admin recipients, who have no
bell — research §5.)

## 4. DTO changes — references only, never bytes

### 4.1 `PublicUser` (`server/src/services/auth.service.ts` → `serializeUser`)

| Field | Type | Rule |
|---|---|---|
| `photoUrl` | `string \| null` | **Versioned** (FR-012/C1): `'/api/users/<id>/photo?v=<photoVersion>'` when `hasPhoto` is true, else `null`. Derived from the `hasPhoto` flag + `photoVersion` counter — `serializeUser` never selects the bytes (C6). |
| `hasPhoto` | `boolean` | The §1 maintained flag, verbatim. |
| `photoVersion` | `number` | The §1 counter, verbatim (clients pass it back as `expectedPhotoVersion` for moderation, contracts §5). |
| `photoRemovedNoticeAt` | `string \| null` | ISO string of the §1 field. |

Carried automatically by login, `GET /api/auth/me`, `PATCH /api/auth/me`, and the photo
endpoints' `{ user }` responses. The client `PublicUser` type mirrors these fields.

### 4.2 Volunteers list row (`listVolunteers`, `server/src/services/volunteer.service.ts`)

Rows already carry `linkedUserId` (the linked student `User`, resolved in one batched query).
That query's projection additionally reads the `hasPhoto` flag and `photoVersion` (never the
bytes, C6), and each row gains:

| Field | Type | Rule |
|---|---|---|
| `photoUrl` | `string \| null` | Versioned: `'/api/users/<linkedUserId>/photo?v=<photoVersion>'` when the linked account has a photo, else `null`. Rows with no linked account: `null`. |
| `hasPhoto` | `boolean` | As above. |
| `photoVersion` | `number` | The linked account's counter (drives the row's moderation action, contracts §5); `0` when unlinked. |

`getVolunteerProfile` applies the same rule (its payload already resolves linked users), so the
volunteer profile page header shows the same avatar/initials as the list row.

### 4.3 Opportunity applicants + live attendees

Each application DTO returned by `listOpportunityApplicants` (opportunity service) and each
`LiveAttendee` (checkin service) gains, via the shared `attachApplicantPhotos` batch helper
(one `User` query per list, projecting the `hasPhoto` flag + `photoVersion` only — never the
bytes):

| Field | Type | Rule |
|---|---|---|
| `userPhotoUrl` | `string \| null` | Versioned: `'/api/users/<application.user>/photo?v=<photoVersion>'` when that user has a photo, else `null`. |
| `userHasPhoto` | `boolean` | As above. |
| `userPhotoVersion` | `number` | The applicant's counter (moderation from these surfaces passes it as `expectedPhotoVersion`). |

The underlying `Application` document is **not** modified — these are serialisation-time
fields, like the existing live-only `absenceCount`. In the current system every live attendee
is an accepted application, so `application.user` always exists; **defensively**, a row that
ever lacks a user account gets `userPhotoUrl: null` / `userHasPhoto: false` and renders
name-initials only (Goldfish M13).

### 4.4 Admin user-management list (`GET /api/users` rows)

The admin-only users list (`listUsers`, rendered today by the Deans page for `role: 'dean'`)
gains, per row and for **every** role the list can return (dean, student, admin):

| Field | Type | Rule |
|---|---|---|
| `photoUrl` | `string \| null` | Versioned, as §4.1. |
| `hasPhoto` | `boolean` | The maintained flag. |
| `photoVersion` | `number` | The counter — the row's «إزالة الصورة» action sends it as `expectedPhotoVersion` (contracts §5). |

This is the surface that makes FR-018 executable for staff photos (Goldfish C2): the
moderation action lives on these rows (and on the Volunteers surfaces of §4.2 for students).

### 4.5 Unchanged payloads (explicitly)

Registration approvals, reports/exports, certificates, and every news payload carry **no**
photo fields (research §7). The admin users list is **not** in this section — it gains the
§4.4 fields. No payload anywhere gains a `photo` data-URL field.

## 5. Client-side derived data (no storage)

| Concept | Rule |
|---|---|
| Initials | From `fullName` by the ONE shared derivation in `client/src/utils/avatar.ts`, with the normalisation and Arabic rules of research §7 (normalise → drop title tokens → «عبد» compounds as one unit → first letters of the first two units; single unit → its first two letters; «الـ»-prefixed tokens contribute the letter after «الـ»). The derivation input is the linked `User.fullName` wherever an account is linked (the header's string), else the row's displayed name — so a person renders identically on every surface (FR-010). |
| Initials colour | Deterministic hash of the **normalised** `fullName` (same normalisation as the initials) → one of six fixed deep palette tones (white initials). Name-keyed (not id-keyed) so the same person matches across `Volunteer` and `User` surfaces (research §7). Identical names → identical initials **and** colour, by design (recorded in FR-010). |
| Blob object URLs | Runtime-only, from the shared `photoBlobCache` (research §1), keyed by the **versioned** `photoUrl`; revoked on LRU eviction; never persisted. |
| Crop state | Dialog-local (image element, zoom, offset); only the final square data URL leaves the dialog, in the `PUT` body. |

## 6. Invariants & state rules

1. **One photo per user** (FR-002): `User.photo` is a single string; a successful `PUT`
   replaces it atomically. There is no history or gallery.
2. **Server is the only writer of the stored form**: whatever the client sends, the record
   only ever contains the pipeline's 256×256 JPEG output (or `''`). Every write also maintains
   `hasPhoto` and increments `photoVersion` in the same single-document atomic update.
3. **Removal returns to initials**: own removal and moderation removal both set `photo = ''`
   (+ `hasPhoto = false`, `photoVersion += 1`). Moderation additionally sets
   `photoRemovedNoticeAt` and creates the §3 notification and a §2 audit record. The mechanism
   (Goldfish M1 — the codebase has no multi-document transactions): the photo fields live on
   ONE document and are written by a single conditional atomic update
   (`findOneAndUpdate` with the `photoVersion` condition for moderation); the notification and
   audit writes follow, and if either fails the request fails **and the document update is
   compensated** (the prior photo fields are restored) — the operation is all-or-nothing by
   construction + compensation, not by transaction.
4. **Upload does NOT clear the notice**: a successful `set_photo` leaves
   `photoRemovedNoticeAt` untouched. Only the dismiss endpoint clears it (M1/M20). A moderation
   removal issued against a stale version changes nothing at all (invariant 8).
5. **Photo visibility is not faculty-scoped** (Q3-B / FR-015, Constitution Amendment A1):
   the serving route authorises any active authenticated member for any user id. List
   membership/scoping rules are unchanged — this invariant governs only photo bytes.
6. **Non-active accounts cannot write**: the global auth middleware rejects non-active
   requests with 403 before any photo route runs (US1 scenario 7); reads of others' photos
   likewise require an active session. The middleware re-reads the user from the DB on every
   request, so a mid-session disable takes effect on the very next request (Goldfish m13).
7. **Payload hygiene** (FR-012): a data-URL string must never appear in any list, session, or
   detail JSON — enforced by DTO construction (§4), by `photo` being `select: false` (§1),
   and asserted by tests that scan responses for `data:image`.
8. **Moderation is version-targeted** (FR-018/M1): a moderation removal executes only when
   the target's current `photoVersion` equals the request's `expectedPhotoVersion`; otherwise
   nothing is written and the result is `version_conflict` (the photo the admin judged no
   longer exists; the newer photo survives untouched).
9. **Non-active targets are unservable** (Goldfish M6): the photo route answers the standard
   `404` when the **target** user's status is not `active` — a disabled/rejected user's photo
   stops being served immediately, whatever bytes remain stored; if the account is later
   deleted, the photo goes with the record.
