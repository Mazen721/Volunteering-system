# Data Model: News Section («الأخبار»)

**Feature**: `002-news-section`
**Date**: 2026-11-30
**References**: [spec.md](./spec.md), [research.md](./research.md)

---

## 1. Shared Domain Additions

| Constant | Location | Values / Definition |
| --- | --- | --- |
| `NEWS_PHOTO_MAX_LENGTH` | `server/src/constants/enums.ts` | `1_400_000` chars — equals `CUSTOM_COVER_MAX_LENGTH` (≈ 1 MB data URL); photo validation reuses `CUSTOM_COVER_DATA_URL_PATTERN` (jpeg/png/webp data URLs only) |
| `NEWS_LIST_MAX_LIMIT` | `server/src/constants/enums.ts` | `50` — hard cap for `GET /api/news?limit=`, following the capped-list pattern of `OPPORTUNITY_LIST_MAX_LIMIT`. List paging is **cursor-based** (no offset): the cursor is an opaque base64url encoding of the last returned item's `(date, createdAt, _id)`; a malformed cursor is rejected `400` (contracts §2) |
| `NEWS_FETCH_ERROR_CODES` (`NewsFetchErrorCode`) | `server/src/constants/enums.ts` | `'NOT_FACEBOOK' \| 'FETCH_BLOCKED' \| 'NO_DATA' \| 'TIMEOUT' \| 'NETWORK_ERROR'` — structured fetch-preview failure codes (research §4) |
| `NEWS_FETCH_WARNING_CODES` (`NewsFetchWarningCode`) | `server/src/constants/enums.ts` | `'PHOTO_MISSING' \| 'DATE_MISSING' \| 'PHOTO_TOO_LARGE' \| 'PHOTO_INVALID' \| 'TITLE_MISSING' \| 'BODY_MISSING' \| 'TITLE_TRUNCATED'` — partial-success warnings on the fetch preview (research §4) |
| `NEWS_IMAGE_MAX_DIMENSION` | `server/src/constants/enums.ts` | `8192` — maximum accepted input image dimension in px per side (research §1) |
| `NEWS_IMAGE_MAX_PIXELS` | `server/src/constants/enums.ts` | `40_000_000` (40 megapixels) — maximum accepted input image pixel count (research §1) |
| `NEWS_IMAGE_MAX_FRAMES` | `server/src/constants/enums.ts` | `100` — maximum accepted input image frame count (research §1) |
| `NEWS_IMAGE_TARGET_MAX_DIMENSION` | `server/src/constants/enums.ts` | `2048` — stored photos are downscaled to at most this many px on the longest side (research §1) |
| `NEWS_IMAGE_JPEG_QUALITY` | `server/src/constants/enums.ts` | `82` — stored photos are re-encoded as JPEG at this quality (EXIF stripped by the re-encode; research §1) |
| `NEWS_FETCH_DEADLINE_MS` | `server/src/constants/enums.ts` | `15_000` — the single overall deadline shared by the fetch-preview page + photo fetches (research §4) |
| `NEWS_FETCH_CLIENT_TIMEOUT_MS` | client news form / API layer | `20_000` — the client's fetch-preview call timeout, set above the server deadline (research §4) |
| `NEWS_FETCH_RATE_PER_ADMIN` | `server/src/constants/enums.ts` | `20` requests/hour per admin for `fetch-preview` (research §4) |
| `NEWS_FETCH_RATE_GLOBAL` | `server/src/constants/enums.ts` | `100` requests/hour globally for `fetch-preview` (research §4) |
| `NEWS_FETCH_MAX_CONCURRENT` | `server/src/constants/enums.ts` | `3` — concurrency semaphore bounding simultaneous outbound fetches (research §4) |
| `NEWS_FETCH_DEDUP_TTL_MS` | `server/src/constants/enums.ts` | `300_000` — dedup cache TTL for repeated previews of the same URL (research §4) |
| `NEWS_URL_MAX_LENGTH` | `server/src/constants/enums.ts` | `2_048` — maximum accepted length of a submitted fetch/source URL (research §4) |

No new enumerations are added to the client beyond the mirrored fetch error/warning codes; all news UI strings live in a new `AR.news` section of `client/src/constants/ar.ts` (Constitution Principle II).

---

## 2. Entities & Mongoose Schemas

### 2.1 `NewsItem` (`server/src/models/NewsItem.ts` — new)

One published news article. There is **no lifecycle/status field**: per Clarify Q5-A an item exists only once saved, and saving publishes it immediately; deletion is a hard delete.

| Field | Type | Required / Default | Constraints & Validation |
| --- | --- | --- | --- |
| `_id` | `Types.ObjectId` | Auto | Primary key |
| `title` | `string` | Required | Trimmed, non-empty, max 200 chars (Zod) |
| `summary` | `string` | Required | Trimmed, non-empty, max 300 chars (Zod) — the short text shown on cards |
| `body` | `string` | Required | Trimmed, non-empty, max 20,000 chars (Zod) — full text, or the excerpt text when `isExcerpt` is true |
| `photo` | `string` | Required | Base64 data URL (`image/jpeg|png|webp`), validated by `CUSTOM_COVER_DATA_URL_PATTERN`, max `NEWS_PHOTO_MAX_LENGTH`. Before storage the image is processed by the `sharp` pipeline (research §1): decode-verified (magic bytes/format), checked against `NEWS_IMAGE_MAX_DIMENSION` (8192 px/side), `NEWS_IMAGE_MAX_PIXELS` (40 MP), and `NEWS_IMAGE_MAX_FRAMES` (100), downscaled to at most `NEWS_IMAGE_TARGET_MAX_DIMENSION` (2048 px longest side), and re-encoded as JPEG at quality `NEWS_IMAGE_JPEG_QUALITY` (82) — the re-encoded bytes are stored, and a post-encode result over the ~1 MB cap is rejected (`PHOTO_TOO_LARGE` in the fetch flow). **Excluded from every list/detail DTO** (`.select('-photo')`); served only via `GET /api/news/:id/photo` |
| `date` | `Date` | Required | The post's calendar date stored at **12:00 UTC** (research §5); displayed with `ar-EG` in `timeZone: 'UTC'` so the shown day never shifts. Fetched instants are converted to their Africa/Cairo calendar day before storage (research §5) |
| `sourceUrl` | `string` | Default `''` | Trimmed; when non-empty must be an `http(s)` URL (Zod). `''` for purely manual items with no source. This is the **display** URL, stored as entered (after the fetch flow stores the final canonical post URL) |
| `sourceKey` | `string` | Default `''` | The **canonical** form of `sourceUrl`, computed by the server on create/update by **deterministic normalization only**: scheme/host lowercased, trailing slash stripped, tracking parameters (`fbclid`, `utm_*`) stripped, and the `/share/p/<id>/` and `/share/<id>/` path forms normalized to a share key. No network resolution is performed and no share→canonical mapping exists, so a share link and the same post's canonical permalink produce different keys (an admitted duplicate-detection limit, FR-013). Duplicate matching and seed matching use `sourceKey`, never the raw display string (FR-013, research §8). `''` when `sourceUrl` is empty |
| `isExcerpt` | `boolean` | Default `false` | True when `body` is an excerpt of the source post; drives the detail-page excerpt notice (FR-016). Fetch-preview always returns `true` for fetched text (research §3). **Cross-field rule (Zod): `isExcerpt === true` requires a non-empty `sourceUrl`** — the notice points readers to the source |
| `createdBy` | `Types.ObjectId` | Required | Ref `'User'` — always an `admin` (FR-014) |
| `updatedBy` | `Types.ObjectId` | Required | Ref `'User'` — the admin who last modified the item; set to `createdBy` at creation and updated by the service on every update (research §9) |
| `createdAt`, `updatedAt` | `Date` | Auto | UTC timestamps (Mongoose `timestamps: true`) |

**Indexes on `NewsItem`:**
1. `{ date: -1, createdAt: -1, _id: -1 }` — the listing order (newest first, FR-001) including the final `_id` tie-breaker, and the home-block "latest 3" query.
2. `{ sourceKey: 1 }` — non-unique; supports the canonical duplicate-source check (FR-013) and seed matching. Duplicates are **warned about, never blocked**, so no unique constraint is placed on this field.

**No `origin` field**: the schema deliberately stores no fetched-vs-manual marker on the item. Provenance for fetched content is preserved by the fetch-preview audit records (§2.2), which log every fetch attempt against the submitted link's `sourceKey` — that is why no `origin` field is stored.

**Validation & Integrity Rules:**
- A published item always has a photo (FR-012): `photo` is required on create; on update it may be **omitted** (keep the stored photo) but may never be set to `''` — unlike `customCover`, a news photo cannot be cleared, only replaced. The full per-field PATCH matrix is contractual (contracts §2).
- **Length limits (FR-022)**: `title` ≤ 200, `summary` ≤ 300, `body` ≤ 20,000 chars, enforced by Zod on create and update; an over-limit value is rejected with an Arabic validation message — never silently truncated. (The single exception is the fetch-derived summary suggestion, §3.4.)
- Duplicates are detected at the service layer by `sourceKey` (`GET /api/news/source-exists` + a `duplicateSource` flag on create/update responses, self excluded on update); the write still succeeds after the admin confirms (FR-013).
- No faculty field exists on the entity: news is university-wide with no scoping (FR-006). `buildScope` is **not** applied to any news query.
- No counters, no cross-entity references besides `createdBy`/`updatedBy`; Constitution Principle IV's capacity/idempotency machinery does not apply (noted in plan.md).

### 2.2 Audit Records (research §9) — `server/src/models/NewsAuditRecord.ts`

News create/update/delete actions and fetch-preview attempts write immutable audit records with this exact shape:

| Field | Type | Definition |
| --- | --- | --- |
| `actor` | `{ userId: Types.ObjectId, role: string }` | The admin who performed (or attempted) the action |
| `action` | enum | `'create' \| 'update' \| 'delete' \| 'fetch_preview'` |
| `itemId` | `Types.ObjectId \| null` | The affected item; `null` for fetch attempts and for failed creates |
| `sourceKey` | `string \| null` | The canonical source key concerned (fetch attempts, duplicate-relevant mutations); `null` when no source link is involved |
| `timestamp` | `Date` | UTC time of the attempt |
| `result` | enum | `'success' \| 'validation_error' \| 'forbidden' \| 'not_found' \| 'fetch_failed'` |
| `changedFields` | `string[]` | Changed field **names** only (updates); empty otherwise — photo data is never written to an audit record |

Failed mutation attempts (validation errors, forbidden attempts, not-found targets) **are** audited with the matching `result` value and are written at the **route layer**, which sees every attempt; successful mutations are recorded with `result: 'success'`. Fetch attempts are audited with `action: 'fetch_preview'`, the submitted URL's `sourceKey`, and `result: 'success'` or `'fetch_failed'`.

---

## 3. DTOs (server → client, mirrored in `client/src/types/index.ts`)

### 3.1 `NewsListItemDTO` — listing, home block, admin manage list
`{ _id, title, summary, date (ISO string), sourceUrl, isExcerpt, photoUrl, isNewest }`
- `photoUrl` is the path `/api/news/:id/photo` (the raw `photo` data URL is never sent). Clients load it through the authenticated blob mechanism (research §1), never as a bare `<img src>`.
- `body` is excluded from list payloads (Phase-20 payload discipline).
- `isNewest` is a **server-computed flag**: exactly one item in the whole collection — the first of the `date desc, createdAt desc, _id desc` ordering — carries `isNewest: true`, regardless of which page is returned; the «أحدث خبر» marker renders from this flag (FR-002). The home block ignores the flag and shows no marker.

### 3.2 `NewsDetailDTO` — detail page
`{ _id, title, summary, body, date (ISO string), sourceUrl, isExcerpt, photoUrl, createdAt, updatedAt }`

### 3.3 `NewsAdminDTO` — create/update responses
`NewsDetailDTO & { createdBy, duplicateSource: boolean }` — `duplicateSource` is true when another item already carries the same non-empty canonical `sourceKey` (the item itself excluded on update; FR-013 warning surfaced after save, in addition to the form's pre-submit `source-exists` check).

### 3.4 `NewsFetchPreviewDTO` — `POST /api/news/fetch-preview` success payload
`{ title, summary, body, date (ISO string | null), photo (data URL | null), sourceUrl, isExcerpt: true, warnings: NewsFetchWarning[] }`
- `summary` is derived server-side from the fetched body (first ~300 chars, word-boundary trimmed) as an editable starting point; the admin owns the final summary text. When the body prefix contains no word boundary (spaceless text — a long URL or hashtag), derivation falls back to a **hard truncate** at the limit so the suggestion is never empty and never over-limit (FR-022).
- `date` is `null` when Facebook exposed no date — the form then requires the admin to pick the date manually (`DATE_MISSING` warning).
- `NewsFetchWarning` = `{ code: NewsFetchWarningCode, message: string }` with Arabic `message` (FR-011); codes are defined in §1 (research §4).
- **Minimum usable field set**: a preview is returned (partial success) when at least a title **or** a body was extracted; missing title/body surface as `TITLE_MISSING`/`BODY_MISSING` warnings. When neither is usable, the endpoint fails with `NO_DATA` instead (research §4).
- On failure the endpoint returns the standard error contract `{ message, code }` with `code: NewsFetchErrorCode` (research §4) and persists nothing.

---

## 4. State & Lifecycle

`NewsItem` has no state machine:

```text
(form only — incl. fetched preview) ──save──▶ published (visible to all members)
published ──edit──▶ published (fields updated in place)
published ──delete (after confirmation)──▶ gone (detail returns 404, FR-005)
```

Unsaved content — typed or fetched — exists solely in the client form (Clarify Q5-A / FR-015). There is no draft, hidden, or archived state; Q5-C's "hide instead of delete" was not chosen.
