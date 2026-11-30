# Phase 0 Research & Architecture Decisions: News Section («الأخبار»)

**Feature**: `002-news-section`
**Date**: 2026-11-30
**References**: [spec.md](./spec.md) (incl. §Clarifications, Session 2026-11-30), [constitution.md](../../.specify/memory/constitution.md), `specs/001-volunteer-hours-v2/research.md`

All decisions were resolved against the existing codebase (`server/src/models/Opportunity.ts`, `server/src/services/opportunity.service.ts`, `server/src/middleware/auth.ts`, `client/src/components/MobileBottomNav.tsx`, `client/src/components/navLinks.ts`) — this feature introduces **one approved new runtime dependency**: `sharp` on the server only, as the image decode/re-encode codec (§1). The fetch transport uses Node built-ins only (§4); the client gains no new dependency.

---

## 1. News Photo Storage & Serving — Reuse the `customCover` Pattern

- **Decision**:
  - Store the photo **inside the platform** as a base64 data URL string on the `NewsItem` document (field `photo`), exactly like `Opportunity.customCover`: the client downscales before upload, and the server validates with the same rules (reuse `CUSTOM_COVER_DATA_URL_PATTERN` — `image/jpeg|png|webp` data URLs only — under a news-named constant `NEWS_PHOTO_MAX_LENGTH = CUSTOM_COVER_MAX_LENGTH` = 1,400,000 chars ≈ 1 MB).
  - List, detail, and admin DTOs **exclude** `photo` (`.select('-photo')`, the Phase-20 performance rule) and carry a `photoUrl` path instead: `GET /api/news/:id/photo` decodes the data URL and streams it with a SHA-256-derived `ETag` and `304` handling, mirroring `getOpportunityCoverImage`.
  - One deliberate difference from the opportunity cover route: the cover route is public, but news is members-only (FR-004), so the news photo route sits **behind** the global `authenticate` middleware and `requireRole('admin', 'dean', 'student')`.
  - **Display mechanism (Goldfish C1)**: because the route requires a Bearer JWT and a browser cannot attach an `Authorization` header to a native `<img>` load, the client MUST NOT point `photoUrl` at an `<img src>` directly. Instead, the `useNews`/`NewsCard` layer fetches the photo **through the authenticated API client (Axios) as a blob** and renders an object URL. A client test MUST render a card through this real mechanism (blob fetch → object URL), not merely assert the API response.
  - **Client blob cache (Analyze M-09)**: fetched blobs live in an in-memory cache — a `Map` keyed by `photoUrl` storing `{ etag, objectUrl }`, capacity **50 entries** with **LRU eviction** (evicting an entry revokes its object URL). Component unmount does **NOT** revoke an object URL while its entry is cached. On revalidation the API client sends `If-None-Match` with the cached ETag; a `304` response reuses the cached entry unchanged. The detail page, the manage list, and the edit-form preview MUST all load photos through this same cache/mechanism.
  - **Cache & response hardening (Goldfish M9)**: the photo response carries `Cache-Control: private, max-age=0, must-revalidate` with the `ETag`, so a replaced photo — and a deleted item's photo — takes effect immediately (no 24-hour stale window), while revalidation keeps repeat loads cheap. The response also sets `X-Content-Type-Options: nosniff` and a restrictive `Content-Security-Policy` (e.g. `default-src 'none'; sandbox`) so a served photo can never be reinterpreted as active content.
  - **Image safety (Goldfish M10, codec approved in Analyze C-01)**: a data-URL pattern check alone is not sufficient. Before storage, every photo — fetched, manually uploaded, or seeded — is processed with **`sharp`** (the feature's one approved new server dependency): **decode-verified** (the image must actually decode and its format must match the declared type), checked against the published input limits — max dimension **8192 px per side** (`NEWS_IMAGE_MAX_DIMENSION`), max **40 megapixels** (`NEWS_IMAGE_MAX_PIXELS`), max **100 frames** (`NEWS_IMAGE_MAX_FRAMES`) — then downscaled to at most **2048 px on the longest side** (`NEWS_IMAGE_TARGET_MAX_DIMENSION`) and **re-encoded as JPEG at quality 82** (`NEWS_IMAGE_JPEG_QUALITY`); the re-encoded bytes are what get stored, and a post-encode result over `NEWS_PHOTO_MAX_LENGTH` (~1 MB) is rejected (in the fetch flow: the `PHOTO_TOO_LARGE` warning). Decoding + re-encoding defeats decompression bombs and strips EXIF and any other embedded metadata (the re-encode drops it).
- **Rationale**:
  - FR/Assumptions require the platform to keep its own copy of the photo so later Facebook edits/deletions never break published news; hotlinking Facebook's CDN is therefore disqualified by the spec itself.
  - Reusing the audited cover pipeline (validation, ETag serving, DTO exclusion) inherits its performance and security properties instead of inventing a second image path.
- **Alternatives Considered**:
  - *Store the Facebook CDN URL and hotlink*: Rejected — violates the spec's capture-at-creation assumption and breaks when Facebook rotates CDN URLs.
  - *Binary storage via `multer` + filesystem*: Rejected — no existing upload-to-disk pipeline exists in the codebase; the data-URL pattern is the house standard and keeps Railway/Vercel deployment stateless.

---

## 2. Facebook Link Extraction — Server-Side Open Graph Fetch over a Pinned Transport

- **Decision**:
  - Implement `server/src/services/newsFetch.service.ts` on Node's built-in `https`/`http` modules with the DNS-pinning transport of §4 (no `axios`/`cheerio` added, and global `fetch` is **not** used for the outbound requests because it offers no address pinning): `POST /api/news/fetch-preview` (admin-only) fetches the submitted URL with **manual redirect handling** (max 3 hops — each `Location` is followed explicitly only after the full per-hop re-validation of §4; share links such as `facebook.com/share/p/…` redirect to the canonical post), a browser-like `User-Agent`, `Accept-Language: ar,en`, and one overall deadline shared by the page and photo fetches (§4). Every hop is validated **before** it is requested — automatic redirect following is forbidden because it fetches first and lets the caller check afterwards.
  - Parse Open Graph tags from the returned HTML with a small **bounded** tokenizer (no unbounded regex over arbitrarily large HTML; input is byte-capped first, §4), tolerant of attribute order, with HTML-entity decoding and post-decode length checks; control characters and bidi-override characters are stripped from all extracted text (Goldfish M14). Extraction mapping rules (Goldfish M7c):
    - `og:title` → title candidate, **unless** it is a generic title per the deterministic table below, in which case the headline is derived from the first line of `og:description`; a title longer than the 200-char cap is truncated for the form **with** a `TITLE_TRUNCATED` warning — never silently.
    - `og:description` → body candidate (always flagged excerpt, §3).
    - `og:image` → the **first** `og:image` in document order is the primary photo (spec Edge Case: multiple photos).
    - `article:published_time` → date when present (rare on posts); when no machine-readable date exists, the preview carries `DATE_MISSING` and the admin enters the date manually (see the date-signal table below).
  - **Deterministic extraction heuristics (Analyze M-11)** — no judgement calls at runtime:
    | Rule | Deterministic definition |
    | --- | --- |
    | Generic title | The `og:title` is empty/whitespace, exactly `"Facebook"`, or exactly equal to `og:site_name` |
    | Headline derivation | Only when the title is generic: the headline is the first line of `og:description` |
    | Usable title | Non-generic **and** ≥ 3 non-space characters; otherwise `TITLE_MISSING` |
    | Usable body | ≥ 20 non-space characters; otherwise `BODY_MISSING` |
    | Minimum usable set | At least a usable title **or** a usable body; neither usable → `NO_DATA` (§4) |
    | Login wall | The final URL path starts with `/login` or `/checkpoint`, **or** (`og:title` == `"Facebook"` **and** no `og:image`) → `FETCH_BLOCKED` (§4) |
  - **Date signals for the five launch posts (Goldfish M7b, resolved in Analyze M-03)**: the five known dates were established from the posts' **displayed dates during the concept harvest — not from a machine-readable OG field**:
    | # | Post (FR-017 order) | Known date | Machine-readable date signal |
    | --- | --- | --- | --- |
    | 1 | Medical caravan (`share/p/1JSGmP8dew/`) | 2026-11-15 | None established — displayed date at harvest |
    | 2 | «أيادي مصر» fair (`share/1A1bE8R9BR/`) | 2026-10-25 | None established — displayed date at harvest |
    | 3 | Heart Day (`share/152BGEFJhse/`) | 2026-10-05 | None established — displayed date at harvest |
    | 4 | Diabetes Day (`share/p/1AVcv5pfRD`) | 2026-11-14 | None established — displayed date at harvest |
    | 5 | AI forum (`share/p/1A9ewi6Kun`) | 2026-11-19 | None established — displayed date at harvest |
    > **Pairing correction (T063 verification, 2026-11-30)**: the original harvest labels above were rotated relative to the URLs. The pairing was re-verified by two independent signals that agree on all five posts — resolution of each share link to its canonical post (posted timestamp + content) and visual inspection of the harvested photos (the caravan banner itself carries its date) — and the table now shows the verified pairing. The photos `news1.jpg`–`news5.jpg` follow the FR-017 URL order.
    Fetch-preview therefore tries `article:published_time` and equivalent page metadata, and for posts without one returns `DATE_MISSING`; the admin enters the date manually. The fetch-test fixtures MUST reflect this: at least one fixture has no date signal and asserts the `DATE_MISSING` path.
  - Download the `og:image` photo **server-side** in the same request (see §4 for allowlists/caps) and return it as a data URL inside the preview payload. The endpoint **persists nothing** — the preview lives only in the form until the admin saves (FR-007/FR-015, Clarify Q5).
- **Rationale**:
  - The platform holds no Facebook account, page access, or Graph API credentials (spec Assumptions), so OG metadata is the only credential-free extraction channel; the concept round proved it yields the real photo and headline for all 5 supervisor posts, with their dates established from the displayed dates at harvest.
  - A ~40-line OG extractor is proportionate; a full HTML parser dependency for five meta tags is not.
- **Alternatives Considered**:
  - *Facebook Graph API / oEmbed*: Rejected — requires an app review + page access token the university has not granted; oEmbed endpoints were deprecated for unauthenticated use.
  - *Client-side fetch of the post page*: Rejected — CORS blocks it, and extraction must be server-side anyway to download and store the photo.
  - *Headless-browser scraping*: Rejected — heavy, brittle, and operationally unjustifiable for an admin-only, low-volume tool.

---

## 3. KNOWN LIMIT — Fetched Text Is an Excerpt, and the `isExcerpt` Rule

- **Decision**:
  - Facebook serves only a shortened excerpt (~200 characters) of a post's text in `og:description`; **the complete verbatim post text is not retrievable** without page access (post pages are login-walled). This is a platform limit, not an implementation gap.
  - Therefore `fetch-preview` **always** returns `isExcerpt: true` for link-fetched text (trailing `…` trimmed for display). The form shows the flag state, and the admin may clear it only after completing the full text manually. Manual entries default to `isExcerpt: false`.
  - Publishing an excerpt is allowed (Clarify Q4-C): the detail page renders the notice «هذا مقتطف من الخبر — التفاصيل الكاملة في المصدر» with the «المصدر» link whenever `isExcerpt === true` (FR-016).
- **Rationale**:
  - Any completeness heuristic (length, punctuation) would sometimes present an excerpt as full text — exactly what Q4-C forbids. Defaulting fetched text to "excerpt" is the only honest rule available without page access.
- **Alternatives Considered**:
  - *Treat long excerpts as full text*: Rejected — unverifiable and misleading to readers.
  - *Block publishing excerpts until completed (Q4-B)*: Rejected by the decision-maker in Clarify.

---

## 4. Fetch Safety & Structured Failure Taxonomy

- **Decision**:
  - **URL gate (FR-010)**: the submitted URL must parse, use `https`, carry no userinfo, use the default port, and match the Facebook post/share path grammar on hostname `facebook.com` or a `*.facebook.com` subdomain (redirector paths such as `/l.php` are rejected); anything else is rejected before any network call with code `NOT_FACEBOOK` (HTTP 400, Arabic message). The submitted URL is capped at `NEWS_URL_MAX_LENGTH` (2,048 chars).
  - **SSRF guards & transport (Goldfish C2, mechanism specified in Analyze C-02)**: the transport is Node's built-in `https`/`http` modules with a **custom `lookup` that returns ONLY the pre-validated addresses (DNS pinning)**, preserving SNI and `Host` headers — global `fetch` is not used because it cannot pin addresses. Redirects are followed **manually** (max 3 hops). Before **every** request — the initial page request, each redirect hop, and the photo download — the service validates the scheme, host, and port against the allowlist **and** resolves the host through an **injectable resolver interface**, rejecting the request if **any** resolved A/AAAA address falls in a private/reserved range; only those validated addresses are then connected to. Checking the final URL after an automatic redirect follow is explicitly **not** a guard: by then every hop has already been fetched. The photo download is restricted to Facebook CDN hosts (`*.fbcdn.net`, `scontent.*.fbcdn.net`) — the hosts `og:image` legitimately points to — under the same per-request validation. The injectable resolver is the test seam: tests stub the resolver (never global `fetch`) and serve fixture HTML through the test transport. A redirect-to-non-Facebook fixture test is required.
  - **Caps & deadline**: page HTML read is byte-capped at 2 MB (stream cancelled beyond the cap); photo download capped at 5 MB raw and must carry an `image/jpeg|png|webp` content type (verified again by decoding, §1). Page and photo fetches share **one overall deadline**, `NEWS_FETCH_DEADLINE_MS` = **15,000 ms** (not two sequential budgets); the client's fetch-preview timeout is `NEWS_FETCH_CLIENT_TIMEOUT_MS` = **20,000 ms**, set above that deadline.
  - **Failure taxonomy** (all Arabic user messages; nothing is ever persisted by a failed or partial fetch):
    | Code | HTTP | Meaning |
    | --- | --- | --- |
    | `NOT_FACEBOOK` | 400 | Link is not a Facebook post link (FR-010) |
    | `FETCH_BLOCKED` | 422 | Facebook refused or served a non-200 response, a redirect hop left the allowlist or resolved to a forbidden address, or a **login wall was detected on an HTTP 200 response** per the deterministic rule in §2 (final URL path starts with `/login` or `/checkpoint`, or `og:title` == `"Facebook"` with no `og:image`) |
    | `NO_DATA` | 422 | Page loaded but the minimum usable field set (below) was not met |
    | `TIMEOUT` | 422 | The overall deadline expired |
    | `NETWORK_ERROR` | 422 | Network/DNS failure (the fetch threw) — a coded failure, **never** a generic 500 (SC-004) |
    | *(partial success)* | 200 | Preview returned with `warnings[]` — `PHOTO_MISSING`, `DATE_MISSING`, `PHOTO_TOO_LARGE` (photo exceeds `NEWS_PHOTO_MAX_LENGTH` after encoding; admin supplies a downscaled photo manually, FR-011), `PHOTO_INVALID` (photo download returned a wrong content type or failed to decode; admin supplies the photo manually), `TITLE_MISSING`, `BODY_MISSING`, `TITLE_TRUNCATED` |
  - **Partial success vs `NO_DATA` (Goldfish M7d, thresholds in Analyze M-11)**: a preview is a partial success when at least a **usable title** (non-generic and ≥ 3 non-space characters) **or** a **usable body** (≥ 20 non-space characters) was extracted; a missing/unusable title or body is reported as a `TITLE_MISSING`/`BODY_MISSING` warning for the admin to complete. When neither is usable, the result is `NO_DATA`.
  - **Abuse controls (Goldfish M12, values in Analyze M-02)**: `fetch-preview` is admin-only with authorization enforced before any outbound network work, and additionally has: a per-admin rate limit of `NEWS_FETCH_RATE_PER_ADMIN` (**20/hour**) and a global rate limit of `NEWS_FETCH_RATE_GLOBAL` (**100/hour**), a concurrency semaphore of `NEWS_FETCH_MAX_CONCURRENT` (**3**) bounding simultaneous outbound fetches, the shared overall deadline above, and a dedup cache with TTL `NEWS_FETCH_DEDUP_TTL_MS` (**300,000 ms**) so repeated previews of the same URL do not re-fetch. The global JSON parser's 2 MB limit bounds every request body before parsing (contracts §1), and news **read** endpoints are covered by the platform's **existing global rate limiter** — that limiter is the named control; no news-specific read limiter is added (Analyze M-07).
- **Rationale**:
  - FR-009/FR-011/SC-004 demand that every failure mode end in a clear Arabic message with the manual path intact; a coded taxonomy lets the client render precise messages and lets tests assert each mode without live network access.
- **Alternatives Considered**:
  - *Generic 500 on any fetch problem*: Rejected — fails SC-004 (100% of failures must end with a clear message and an intact manual path).

---

## 5. News Date Semantics — Date-Only, Stored at UTC Noon

- **Decision**:
  - `NewsItem.date` is a **calendar date** (the post's day), not an instant. It is stored as a `Date` at **12:00 UTC** on that day and always formatted for display with `Intl.DateTimeFormat('ar-EG', { timeZone: 'UTC', … })`.
  - The admin form uses a date input; its `YYYY-MM-DD` value is parsed to UTC noon by the Zod schema. Fetched dates (when `article:published_time` exists) are instants: they are first converted to their **Africa/Cairo calendar day** and only then stored at UTC noon on that day (Goldfish M7a) — normalizing by the UTC calendar day would shift a post published shortly after midnight Cairo time to the previous day, contradicting the real-post-date requirement.
  - Listing order is `date` descending, `createdAt` descending, with **`_id` descending as the final tie-breaker** (covered by the listing index), so items sharing a date and a `createdAt` millisecond (bulk seed, simultaneous creates) order deterministically across loads and pages. The «أحدث خبر» marker is a **server-computed flag** (`isNewest`) set on the single global newest item, independent of which page is returned (Goldfish M2).
  - **Cursor paging (Analyze C-04)**: list paging is cursor-based, not offset-based — the cursor is an opaque base64url encoding of the last returned item's `(date, createdAt, _id)` triple, and the next page is the items strictly after that triple in the ordering above. This keeps every published item reachable at any collection size (FR-001); a malformed cursor is rejected `400` (contracts §2).
- **Rationale**:
  - Storing a date-only value at midnight UTC would render as the previous day in `Africa/Cairo` (UTC+2) formatting — a classic off-by-one that would corrupt every displayed news date. UTC noon + UTC formatting makes the displayed day identical in every timezone.
- **Alternatives Considered**:
  - *Store midnight Africa/Cairo as UTC instant*: Rejected — couples stored data to one display timezone and breaks if formatting locale changes.

---

## 6. Student Mobile Dock — Generalize the Staff «المزيد» Pattern (Clarify Q2-C)

- **Decision**:
  - `MobileBottomNav.tsx` already implements the staff pattern: 4 primary items + a «المزيد» button opening a bottom sheet (`role="dialog"`, backdrop, icon-chip rows, logout row, close-on-navigate). Generalize it: the sheet renders whenever the role has overflow items, not only for staff.
  - For students: `STUDENT_PRIMARY_PATHS = ['/home', '/opportunities', '/me/applications', '/me/profile']` stay as the 4 primary dock items; the «المزيد» sheet holds **«لوحتي» (`/me`)** and **«الأخبار» (`/news`)**, followed by the same logout row staff see.
  - **Active states (Goldfish M22, route sets pinned in Analyze m-07)**: the two sheets own **separate** route sets. The **student** sheet owns `/me` (the dashboard route only) and `/news` plus its sub-routes. The **staff** sheet owns the staff nav routes that are not staff primaries: `/deans`, `/import-export`, `/activities`, and `/news` plus sub-routes. When the current route is one of the sheet's routes, the «المزيد» dock button shows its active state and the matching sheet row is highlighted. **Precedence rule**: a primary dock item wins over the sheet — `/me/profile` (and `/me/applications`) are student primaries, so on those routes the primary item («حسابي») is highlighted and «المزيد» is **not** active, even though they sit under the `/me` prefix.
  - Staff behaviour is unchanged (same primaries, same sheet contents, approvals badge logic stays staff-only).
- **Rationale**:
  - Since the Phase-2 redesign, `/home` is the student landing page and carries the work feed; `/me` (dashboard) is the least-tapped of the five current dock items and duplicates much of `/home`'s content, so it is the item that moves into the sheet. `/me/profile` stays primary because it hosts account/photo flows. **Recorded assumption (Goldfish M22)**: "least-tapped" is a judgement, not a measurement — the demotion of «لوحتي» is an explicit assumption to validate against real usage after launch (also recorded in spec.md §Assumptions).
  - Reusing the shipped sheet component pattern keeps one dock implementation and one regression surface.
- **Alternatives Considered**:
  - *Six direct dock items*: Rejected — already disproven by the concept round (labels clip at 390px; Clarify Q2 option B/C deliberation).
  - *Move `/me/profile` into the sheet instead of `/me`*: Rejected — profile access (interests, password, and future avatar) is a primary account action; the dashboard is summary content reachable from `/home`.

---

## 7. Admin Management Entry — Inside the News Section, Not a Ninth Navbar Item

- **Decision**:
  - `navLinks.ts` gains exactly one item: `{ to: '/news', label: AR.nav.news, Icon: Newspaper, roles: ['admin', 'dean', 'student'] }` (desktop navbar link for all roles; on staff mobile it lands in the existing «المزيد» sheet automatically, on student mobile in the new sheet per §6).
  - The admin management entry is an **«إدارة الأخبار» button in the listing page header** (rendered for `admin` only) leading to `/news/manage`; the form routes (`/news/new`, `/news/:id/edit`) are linked from the manage page. No separate navbar item is added for management.
- **Rationale**:
  - The admin desktop bar already carries 7 links at the V1 compact height and fits one row at 1280px; an eighth link (news) was proven to fit in the concept round, but a ninth (management) was not and risks wrapping the bar. Management is a section-scoped action, so it lives inside the section — the same pattern as «إضافة فرصة» inside opportunity management.
- **Alternatives Considered**:
  - *Dedicated «إدارة الأخبار» navbar item for admin*: Rejected — unproven fit at 1280px and duplicates the listing-page entry.

---

## 8. Seed of the Five Supervisor Posts — Standalone, Insert-Only, Keyed by Canonical Source Key

- **Decision (Goldfish M8/M24)**:
  - The news seed is a **standalone command** (e.g. `npm run seed:news`, backed by `server/src/seed/newsSeed.ts`) **separate from the demo seed**: the demo seed does not seed news, and the demo seed refuses to run with `NODE_ENV=production` unless the environment variable **`ALLOW_PRODUCTION_DEMO_SEED=1`** is set (Analyze m-03). The documented production procedure is: back up the database, run the news-seed command, then run the post-seed verification in quickstart.md.
  - Matching key is the **canonical source key** (§2/data-model `sourceKey` — **deterministic normalization only**: scheme/host lowercased, trailing slash stripped, `fbclid`/`utm_*` tracking parameters stripped, `/share/p/<id>/` and `/share/<id>/` path forms normalized to a share key; **no network resolution and no share→canonical mapping**), not the raw `sourceUrl` string: the FR-017 list itself mixes trailing-slash forms, so raw-string matching is unreliable. Cross-form duplicates (a share link vs the same post's canonical permalink) remain undetectable, as FR-013 admits.
  - The seed is **insert-only**: an item whose canonical key already exists is left completely untouched — a re-run overwrites **zero** content fields, so admin corrections to seeded items are never clobbered. If the canonical key matches **multiple** existing items, the seed **fails closed** (reports the conflict, changes nothing) rather than guessing.
  - The harvested primary photos are copied into the repo at `server/src/seed/assets/news/news1.jpg` … `news5.jpg` (from `~/workspace/dorak-concepts/news/photos/`) and downscaled once, at seed-authoring time, so each stored data URL stays within `NEWS_PHOTO_MAX_LENGTH` (max dimension 2048px, JPEG quality 82 — the §1 pipeline envelope). The seed builds the data URL from the file bytes, runs it through the §1 `sharp` decode-verify + re-encode pipeline, and asserts the length cap.
  - **Seed bodies**: each seeded item's body = the reachable OG excerpt **plus a composed facts paragraph** (date, place, and facts from the post metadata), reconciling the seed content with the approved concept detail pages, whose bodies were excerpt + composed facts rather than the raw excerpt alone. Full verbatim text is not retrievable (§3), so **all five seed items carry `isExcerpt: true`** and display the excerpt notice with their «المصدر» link, exactly as Clarify Q4-C prescribes. `createdBy` is the seeded admin.
  - **Pairing verification duty**: the URL ↔ photo ↔ date pairing follows the concept-harvest order (FR-017 URL order ↔ `news1`–`news5`). Because SC-006 makes an exact «المصدر» match a delivery criterion, the implementer MUST re-verify each pairing against the live post while authoring the seed, and correct the table if the harvest order differs.
- **Rationale**:
  - Keying on the canonical source key matches the duplicate-warning domain rule (FR-013); insert-only semantics make the seed safe to re-run in any environment without endangering curated content; a separate command keeps launch content loadable in production, where the demo seed must never run.
- **Alternatives Considered**:
  - *Seed via the fetch-preview endpoint at seed time*: Rejected — seed must be deterministic and offline; live Facebook availability cannot be a seed prerequisite.
  - *Upsert (update-in-place) by `sourceUrl`*: Rejected in the Goldfish round — the seeded fields are effectively all content fields, so an upsert silently overwrites admin edits to seeded items on every re-run, and raw-string keying misses the mixed URL forms in the seed list itself.
  - *`deleteMany` + re-insert on every seed*: Rejected — would erase admin edits to the seeded items on re-seed.

---

## 9. Audit Trail for News Management (Goldfish M13)

- **Decision**:
  - News create, update, and delete actions — and fetch-preview attempts — write **immutable** audit records with the exact schema of data-model §2.2: `actor` = `{ userId, role }`; `action` ∈ `create | update | delete | fetch_preview`; **`itemId`** (nullable ObjectId) and **`sourceKey`** (nullable string) as **separate** fields; `timestamp`; `result` ∈ `success | validation_error | forbidden | not_found | fetch_failed`; and for updates the **names of the changed fields only** (`changedFields`).
  - **Failed mutation attempts are audited too** (validation errors, forbidden attempts, not-found targets), written at the **route layer**, which sees every attempt; successful mutations are recorded with `result: 'success'`. Fetch attempts are audited with `action: 'fetch_preview'`, the submitted URL's `sourceKey`, and `result: 'success'` or `'fetch_failed'`.
  - Photo data is **never** written to the audit record (no data URLs, no bytes, no hashes of admin-supplied content beyond what the record fields above carry).
  - `NewsItem` gains an `updatedBy` field (the admin who last modified the item), set by the service on every update.
- **Rationale**:
  - News is published under the university's name from a single admin role; when content is later disputed, the platform must be able to answer who published or changed it and when — the same accountability the rest of the platform's audit surfaces provide.
