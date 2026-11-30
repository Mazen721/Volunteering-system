# API Contracts: Profile Photo (الصورة الشخصية)

**Feature**: `003-profile-photo` | **Date**: 2026-11-30
**Companion docs**: `../spec.md`, `../data-model.md`, `../research.md`, `../plan.md`

> All endpoints are JSON over the existing authenticated API (Bearer JWT, global auth
> middleware + status gate) except the photo-bytes route, which returns `image/jpeg`. Error
> bodies follow the platform shape `{ "message": "<Arabic>" }`. **No response ever contains
> image bytes in JSON** — payloads carry `photoUrl` / `hasPhoto` references only (FR-012);
> bytes move only through §4's route and the §1 upload body.

---

## 1. Set or replace own photo — `PUT /api/auth/me/photo`

Mounted in the protected auth router beside `GET/PATCH /api/auth/me`.

- **Auth**: any authenticated **active** user (student, dean, admin). Non-active → `403` from
  the global status gate before the handler runs.
- **Request body**:

```json
{ "photo": "data:image/jpeg;base64,/9j/4AAQ…" }
```

  The client's cropped square data URL (512×512 JPEG from the crop dialog). Accepted declared
  formats at the pipeline gate: `jpeg`, `png`, `webp`, `gif` (a client may send PNG; the
  stored form is always JPEG; an animated input is stored as its **first frame** only,
  Goldfish M10). The request schema pins the field's maximum length:
  **`PHOTO_UPLOAD_MAX_LENGTH = 300_000` characters** (Goldfish M11 — ≈3–4× the legit client
  output, far under the platform's 2 MB JSON body limit; the cropped upload is ≈40–80 KB by
  construction).
- **Processing** (`profilePhoto.service.ts` → shared `image.service.ts` core): data-URL format
  gate → base64 decode → `sharp` decode-verify (real format must match declared; input caps
  8192px / 40MP / 100 frames) → **the received image MUST be exactly 512×512** (the crop
  canvas; Goldfish M2 — the server never sees the source image, so the Q5-B source minimum of
  FR-003 is enforced client-side and is not re-checkable here; what the server guarantees is
  the fixed canvas, the caps, and the stored form) → first frame only for animated inputs →
  `rotate()` (a second line of defence for direct API uploads; the client already normalises
  EXIF orientation at decode, research §3) → cover-resize to **256×256** → flatten onto white
  → JPEG q82 re-encode (strips EXIF) → stored-length cap 200,000 chars → **identical-reupload
  check**: if the output's SHA-256 equals the caller's most recent moderation-removed hash
  (data-model §2), the upload is rejected (FR-018/M7).
- **Success** — `200`:

```json
{ "user": { "…PublicUser…": "…", "photoUrl": "/api/users/<own-id>/photo?v=3", "hasPhoto": true, "photoVersion": 3, "photoRemovedNoticeAt": "2026-11-30T…" } }
```

  A successful upload increments `photoVersion` and writes a `set_photo` audit record. It
  does **not** clear `photoRemovedNoticeAt` (data-model §6, invariant 4 — only the dismiss endpoint
  clears the notice). Replacement is the same operation (FR-002): the previous photo is
  overwritten atomically; no history is kept.
- **Rate limit** (Goldfish M9): a dedicated per-user limiter on this endpoint —
  **10 uploads per hour per authenticated user** (`photoUploadLimiter`, keyed by user id, on
  top of the global limiter). Exceeding it → `429` «محاولات كثيرة — حاول مرة أخرى لاحقاً» and
  a `set_photo` audit record with `result: 'rate_limited'`.
- **Errors** (one message per condition — Goldfish m5):

| Status | Condition | Message (Arabic) |
|---|---|---|
| 400 | `photo` missing or not a data URL; declared format outside `jpeg`/`png`/`webp`/`gif`; or data URL longer than 300,000 chars | «صيغة الصورة غير مدعومة» |
| 400 | Corrupt bytes, or decoded format ≠ declared format | «تعذر قراءة الصورة — تأكد من سلامة الملف» |
| 400 | Received image is not exactly 512×512 | «أبعاد الصورة غير صحيحة — أعد قصّ الصورة وحاول مجدداً» |
| 400 | Input beyond the shared caps (8192px / 40MP / 100 frames) | «الصورة كبيرة جداً — اختر صورة أصغر» |
| 400 | Pipeline output identical to the photo a moderator removed for this user (M7) | «هذه الصورة أزالها المشرف سابقاً — اختر صورة مختلفة» |
| 429 | Per-user upload limit (10/hour) exceeded | «محاولات كثيرة — حاول مرة أخرى لاحقاً» |
| 403 | Pending / disabled / rejected account | existing status-gate message |
| 401 | No/invalid token | existing auth message |

  Validation failures write a `set_photo` audit record with `result: 'validation_error'`.

## 2. Remove own photo — `DELETE /api/auth/me/photo`

- **Auth**: authenticated active user; removes **only the caller's** photo (FR-004 — there is
  no target parameter).
- **Success** — `200`: `{ "user": { …PublicUser with "photoUrl": null, "hasPhoto": false,
  "photoVersion" incremented } }`; writes a `remove_photo` audit record. Does **not** set
  `photoRemovedNoticeAt` (that flag is moderation-only) and does not clear an already-pending
  one.
- **Errors**: `400` «لا توجد صورة شخصية حالياً» when the caller has no photo (the UI only
  offers removal when one exists; a stale request fails honestly rather than silently
  succeeding); `401`/`403` as §1.
- **Client contract**: the UI precedes this call with the Q4-A confirmation dialog; cancelling
  the dialog issues **no** request.

## 3. Dismiss the moderation notice — `POST /api/auth/me/photo-removal-notice/dismiss`

- **Auth**: authenticated active user. Clears the caller's `photoRemovedNoticeAt`.
- **Success** — `200`: `{ "user": { …PublicUser with "photoRemovedNoticeAt": null } }`.
  Idempotent: `200` with the unchanged user when the flag is already `null`.
- No audit record (a UI dismissal is not a photo event).

## 4. Fetch a user's photo bytes — `GET /api/users/:id/photo`

The single bytes route, mirroring 002's `GET /api/news/:id/photo` discipline with the two
deliberate hardenings below (no-store + `Vary`, Goldfish M8).

- **Auth**: any authenticated **active** member — student, dean, or admin — for **any** user
  id (Q3-B / FR-015 as amended: photo visibility is platform-wide identity, formalised by
  Constitution Amendment A1 v2.0.0; list membership rules are unaffected). Non-active
  requester → `403` (status gate — which re-reads the user from the DB on every request, so a
  mid-session disable is effective on the next request, Goldfish m13); anonymous → `401`.
  The `?v=<photoVersion>` query parameter (FR-012) is a client cache key only; the route
  ignores it for authorisation and serving.
- **Target status** (Goldfish M6): if the **target** user's status is not `active`, the route
  answers the standard `404` below — a disabled/rejected user's photo is never served, even
  though bytes may remain stored on the record.
- **Rate limit** (Goldfish C5): a dedicated per-authenticated-user limiter on this route —
  **600 requests per hour per user** (`photoReadLimiter`, keyed by user id). Legitimate use
  (header + lists + revalidation) is far below this; scripted bulk harvesting hits it within
  the hour. Exceeding it → `429` «محاولات كثيرة — حاول مرة أخرى لاحقاً». Reads are otherwise
  not audit-recorded per request; the aggregate anomaly record of FR-019 (one per user per
  day above 200 distinct photos read) is the audit trail for bulk behaviour.
- **Success** — `200`, body = the stored JPEG bytes, headers:

| Header | Value |
|---|---|
| `Content-Type` | `image/jpeg` |
| `ETag` | `"<first 32 hex chars (128 bits) of the SHA-256 of the stored data URL>"` (same derivation as news; acknowledged property, Goldfish m1: a full-strength content hash is a stable fingerprint — anyone holding a candidate image can confirm via a `304` that it is the user's current photo; accepted, since the route already serves the bytes to any active member) |
| `Cache-Control` | `private, no-store` (M8: face photos are personal data subject to moderation removal; they must not persist in a shared computer's HTTP cache. The client's blob cache is in-memory and revalidates manually with the stored ETag, so `no-store` costs nothing) |
| `Vary` | `Authorization` (M8: the response is authorised per bearer token; caches must not serve one user's authorised response under another's) |
| `X-Content-Type-Options` | `nosniff` |
| `Content-Security-Policy` | `default-src 'none'; sandbox` |

- **Conditional**: `If-None-Match` equal to the current ETag → `304` with an empty body (the
  client's shared blob cache relies on this; a replaced photo yields a new ETag **and** a new
  versioned URL, so a stale photo is never revalidated into use).
- **Errors**: `404` `{ "message": "الصورة غير موجودة" }` when the id is not a valid ObjectId,
  the user does not exist, the user has no photo, **or the target user is not `active`**.
  (JSON error body even on this bytes route, as in 002.)
- **Client contract**: never used as an `<img src>` (no credential header would be sent);
  fetched via the shared authenticated blob mechanism (`photoBlobCache`) and rendered from an
  object URL (FR-012/FR-013). Surfaces with `hasPhoto: false` never call this route.

## 5. Moderation removal — `DELETE /api/users/:id/photo`

Q1-A / FR-018. Mounted in the users router behind a route-layer `requireRole('admin')`
**wrapper** — the 002 news-router pattern (Goldfish M12): the wrapper, not bare middleware,
rejects non-admins so the forbidden attempt can be audit-recorded at the route layer before
the rejection is returned.

- **Auth**: **admin only**. Dean/student → `403` (existing RBAC message) + a
  `moderate_remove_photo` audit record with `result: 'forbidden'`, written by the wrapper.
  Anonymous → `401`. (Attempts by non-active accounts are stopped by the global status gate
  before routing and are not audit-recorded — the FR-019 recorded limitation.)
- **Request body** (JSON, required):

```json
{ "expectedPhotoVersion": 3, "reason": "صورة غير لائقة" }
```

  `expectedPhotoVersion` (required) is the target's `photoVersion` as shown on the surface
  the admin acted from (data-model §4) — the removal is **version-targeted** (M1).
  `reason` is optional free text stored on the audit record (m2).
- **Effect** (all-or-nothing, mechanism in data-model §6, invariant 3): **if the target's current
  `photoVersion` ≠ `expectedPhotoVersion`, nothing is written** and the request fails `409`
  (below). Otherwise one conditional atomic update sets target's `photo` → `''`,
  `hasPhoto` → `false`, `photoVersion` → +1, `photoRemovedNoticeAt` → now; then a
  `'profile_photo_removed'` Notification is created for the target (`link: '/me/profile'`)
  and a `moderate_remove_photo` audit record with `result: 'success'` (carrying the removed
  bytes' SHA-256 as `removedPhotoHash` and the optional `reason`). If the notification or
  audit write fails, the document update is compensated (prior photo fields restored) and the
  request fails — the four effects happen together or not at all. The admin can **only
  remove** — no endpoint lets anyone set or replace another user's photo.
- **Success** — `200`: `{ "message": "تمت إزالة الصورة الشخصية" }`.
- **Errors**: `409` «تم تغيير الصورة منذ عرضها — راجع الصورة الجديدة وحاول مجدداً»
  (version conflict; writes a `result: 'version_conflict'` audit record); `400` when
  `expectedPhotoVersion` is missing/not a number; `404` «المستخدم غير موجود» (invalid id /
  no such user) or «لا توجد صورة شخصية لهذا المستخدم» (user has no photo); both 404s write
  `result: 'not_found'` audit records.
- **UI surfaces** (client): **the admin user-management list (`GET /api/users` rows — every
  role, incl. dean and admin rows; Goldfish C2)**, plus the Volunteers list row actions and
  the volunteer profile page for students — admin-only rendering, behind a confirmation
  dialog (the platform's `ConfirmDialog`), each surface passing the `photoVersion` its DTO
  carried.

## 6. Extended payloads (no new endpoints)

| Payload | Addition | Contract |
|---|---|---|
| Login / `GET /api/auth/me` / `PATCH /api/auth/me` responses | `user.photoUrl`, `user.hasPhoto`, `user.photoVersion`, `user.photoRemovedNoticeAt` | data-model §4.1; `photoUrl` is the versioned reference or `null` (never `''`) when no photo |
| `GET /api/users` rows (admin user management) | `photoUrl`, `hasPhoto`, `photoVersion` per row, all roles | data-model §4.4; drives the row avatar + moderation action (C2) |
| `GET /api/volunteers` rows; `GET /api/volunteers/:id` profile | `photoUrl`, `hasPhoto`, `photoVersion` per row/profile | resolved from the linked student account (data-model §4.2); `null`/`false`/`0` when unlinked or photoless |
| `GET /api/opportunities/:id/applicants` applications; `GET /api/opportunities/:id/live` attendees | `userPhotoUrl`, `userHasPhoto`, `userPhotoVersion` per application | resolved from `application.user` in one batched query (data-model §4.3) |
| `GET /api/notifications` | may contain `type: 'profile_photo_removed'` records | existing shape; title/body/link per data-model §3 |

**Global assertions** (test-enforced): no JSON response from any endpoint contains the
substring `data:image`; photo-bearing list endpoints issue a constant number of `User` queries
independent of row count (one batch per list).

## 7. Endpoint summary

| Method & path | Who | Purpose |
|---|---|---|
| `PUT /api/auth/me/photo` | active user (self) | set/replace own photo (crop upload) |
| `DELETE /api/auth/me/photo` | active user (self) | remove own photo (after Q4-A confirmation) |
| `POST /api/auth/me/photo-removal-notice/dismiss` | active user (self) | dismiss the moderation notice |
| `GET /api/users/:id/photo` | any active member | photo bytes + ETag (Q3-B visibility) |
| `DELETE /api/users/:id/photo` | admin | moderation removal (Q1-A) + notify + audit |
