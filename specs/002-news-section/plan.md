# Implementation Plan: News Section («الأخبار») — Volunteering News from the University Facebook Page

**Branch**: `002-news-section` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-news-section/spec.md` (Specify 2026-11-30, Clarify session 2026-11-30: Q1-A, Q2-C, Q3-A, Q4-C, Q5-A) and the approved concept design in `~/workspace/dorak-concepts/news/` (listing, detail, admin add-form — desktop + 390px mobile, real site).

## Summary

Add a members-only News section («الأخبار») to the Dorak volunteering platform, delivered in 5 gated phases (`N-0` through `N-4`):

1. **Server Foundation (`N-0`)**: `NewsItem` model (photo stored in-platform as a validated data URL, following the audited `Opportunity.customCover` pattern, decode-verified and re-encoded with `sharp` — research §1), Zod validators, news service + DTOs (photo excluded from payloads, served via an authenticated ETag photo route), and the `/api/news` router — reads for all active roles, management **admin-only** on the server (Clarify Q1). No faculty scoping: news is one university-wide stream. Because the photo route sits behind Bearer-JWT auth and browsers cannot send Bearer headers on native image loads, the client displays photos by fetching them through the authenticated API client as blobs and rendering object URLs, held in an in-memory blob cache (research §1). Management actions and fetch attempts write immutable audit records (research §9).
2. **Link Fetch Service (`N-1`)**: `POST /api/news/fetch-preview` — server-side Open Graph extraction from a Facebook post link (photo downloaded and stored, never hotlinked), with a coded Arabic failure taxonomy and partial-result warnings. The fetcher runs over a **DNS-pinned Node `https`/`http` transport** and follows redirects **manually** (max 3 hops), validating scheme/host/port and all resolved addresses before **every** request — it never fetches first and checks afterwards (research §4). Fetched content persists **nothing** until the admin saves (Clarify Q5), and fetched text is always flagged `isExcerpt` because Facebook only serves an excerpt via OG (research §3); publishing an excerpt is allowed with a mandatory detail-page notice (Clarify Q4-C).
3. **Reading Experience (`N-2`)**: `/news` listing (cards with photo, `ar-EG` date, title, summary; exactly one «أحدث خبر» marker as a server-computed flag; **cursor paging** — «تحميل المزيد» loads one page per activation until `nextCursor` is null, so items beyond the first 50 stay reachable at any collection size), `/news/:id` detail (full text, excerpt notice, «المصدر» link), the student-home «أحدث الأخبار» block (latest 3, Clarify Q3-A), the desktop «الأخبار» nav link for all roles, and the student mobile dock's new «المزيد» overflow holding «الأخبار» (Clarify Q2-C, generalizing the staff sheet pattern).
4. **Admin Management UI (`N-3`)**: `/news/manage` list plus the shared create/edit form (`/news/new`, `/news/:id/edit`) with the fetch panel on top and manual fields below, duplicate-source warning, and Arabic validation — per the approved concept form.
5. **Seed & Final Verification (`N-4`)**: The supervisor's 5 Facebook posts seeded as published items (real photos/dates/source URLs, `isExcerpt: true`) via a standalone, idempotent, insert-only news-seed command separate from the demo seed (research §8), the full Principle-V gate, and a live Chrome walkthrough on desktop + 390px mobile with a binding 360px check.

## Technical Context

**Language/Version**: TypeScript 5.x (`"strict": true`) on Node.js 22+ (`server/`) and ES2022/DOM (`client/`) — unchanged from the platform baseline.

**Primary Dependencies**: **One approved addition: `sharp`** (server only) — the image decode-verify + re-encode codec (research §1). Otherwise no new dependencies: server reuses Express `^5.3.0`, Mongoose `^9.12.1`, Zod `^4.6.7` and Node's built-in `https`/`http` (with a DNS-pinning custom `lookup`) for extraction; client reuses React `^19.3.1`, React Router DOM `^7.18.5`, Tailwind CSS `^4.3.5`, Axios `^1.21.1`, `lucide-react` (adds the `Newspaper` icon only).

**Storage**: MongoDB via Mongoose 9 — two new collections (`newsitems` and the news audit records collection). Photos are data-URL strings on the document (≤ ~1 MB each, `NEWS_PHOTO_MAX_LENGTH`), never external URLs. Seed photo files live in `server/src/seed/assets/news/`.

**Testing**:
- `server/`: Node native test runner via `tsx` — new `server/tests/news.test.ts`; fetch-preview is tested with the **injectable resolver stubbed** and fixture OG HTML served through the test transport seam (success / excerpt / no-photo / login-wall / non-Facebook / timeout / redirect-to-non-Facebook / network throw) — **no live network in tests**. The five launch posts' real OG shapes are captured as stubbed fixtures (research §2).
- `client/`: Vitest + Testing Library + MSW — new `client/src/__tests__/news.test.tsx` covering listing/detail/home block/dock sheet/admin form, with MSW handlers for `/api/news*`. One test MUST render a news card through the real photo mechanism (authenticated blob fetch → object URL), not only assert API responses; MSW 500 tests cover the listing and detail error states; a >50-item test covers cursor page traversal.

**Target Platform**: Existing deployment (Express API on Railway + React SPA on Vercel), responsive to 360px in RTL Arabic.

**Project Type**: Full-stack TypeScript web application monorepo (`server/` + `client/`).

**Performance Goals**: Listing payload discipline per the Phase-20 audit — list DTOs exclude `photo` and `body`, `limit` clamped to `NEWS_LIST_MAX_LIMIT` (50) per request with **cursor paging** on the client («تحميل المزيد», one page per activation, until `nextCursor` is null), read endpoints covered by the existing global rate limiter. Photos are served via the ETag photo route with `Cache-Control: private, max-age=0, must-revalidate` so replacements and deletions take effect immediately while `304` revalidation keeps repeat loads cheap. Fetch-preview runs under **one overall deadline shared by the page and photo fetches** (`NEWS_FETCH_DEADLINE_MS` = 15,000 ms); the client's fetch-preview timeout (`NEWS_FETCH_CLIENT_TIMEOUT_MS` = 20,000 ms) is set above that deadline.

**Constraints**:
- 100% Arabic UI; **client-rendered** strings are centralized in `client/src/constants/ar.ts` (`AR.news`, `AR.nav.news`), while **server** messages (Zod validation, fetch warnings and errors) live in the server validators/services and are asserted by server tests; dates `ar-EG`; news `date` is date-only, stored at UTC noon and formatted in UTC (research §5).
- Management is admin-only and server-enforced (FR-014); deans/students are read-only; non-active accounts get `403` everywhere (FR-004).
- No draft state exists (FR-015); no notifications, dashboards, comments, or social features are added (spec Assumptions).

**Scale/Scope**: One university-wide news stream; launch content = 5 seeded items; expected volume is a handful of items per month (admin-published); cursor pagination with client load-more keeps every item reachable at any volume. Photo storage grows ~1 MB per item in MongoDB; at the expected volume this is negligible, but total news-photo storage SHOULD be monitored with an alert threshold noted for operations (no in-app quota UI in this feature).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Status | Design Verification |
| --- | --- | --- |
| **I. 100% TypeScript Strict Mode** | **PASS** | All new files are `.ts`/`.tsx` under `server/src`, `server/tests`, `client/src`; request/response types derive from Zod via `z.infer` (`news.schema.ts`) and are mirrored in `client/src/types/index.ts`; no `any`. |
| **II. Arabic-First & RTL User Experience** | **PASS** | Every news label, validation, error, empty state, and the excerpt notice is Arabic. Client-rendered strings are centralized in `AR.news` (`client/src/constants/ar.ts`); server-side messages (Zod validation, fetch warnings/errors) live in the server validators/services and are asserted by server tests. Dates use `ar-EG`; the news `date` is stored in UTC (UTC-noon rule, research §5); fetched instants are first converted to their Africa/Cairo calendar day (research §5). |
| **III. Server-Enforced RBAC & Faculty Isolation** | **PASS** | Reads: `requireRole('admin', 'dean', 'student')` after the global status gate. Management: `requireRole('admin')` on every mutation and on `fetch-preview`/`source-exists`, enforced in the router (never UI-only). Faculty isolation is **not applicable by design**: news carries no `faculty` field and is identical for all faculties (FR-006), so `buildScope` is deliberately not applied and no cross-faculty enumeration surface exists; unknown IDs return `404` for all roles. |
| **IV. Data Integrity, Concurrency Safety & Idempotency** | **PASS** | The principle's mechanisms (approved-hours accounting, capacity counters, idempotent crediting) have no analogue in news: no counters are maintained and no hours are touched. Applicable residue is honoured: duplicate sources are detected by canonical source key and warned (FR-013), fetch-preview is side-effect-free (safe to retry), the news seed is a standalone idempotent **insert-only** command keyed by the canonical source key so re-running it never overwrites admin edits (research §8), and management actions write immutable audit records (research §9). |
| **V. Automated Verification Gate per Phase** | **PASS** | Every phase (`N-0`..`N-4`) gates advancement on `npm run lint`, `npm run typecheck` (both packages), server tests (`node --import tsx --test`), and client tests (Vitest + MSW); `N-4` adds the live Chrome walkthrough (quickstart.md). |

## Project Structure

### Documentation (this feature)

```text
specs/002-news-section/
├── spec.md              # Feature specification (Specify + Clarify 2026-11-30)
├── plan.md              # This file (/speckit-plan output)
├── research.md          # Phase 0 architecture & stack decisions
├── data-model.md        # Phase 1 NewsItem schema, DTOs, lifecycle rules
├── quickstart.md        # Phase 1 verification & walkthrough guide
├── checklists/
│   └── requirements.md  # Spec quality checklist (16/16 after Clarify)
├── contracts/
│   └── api-contracts.md # Phase 1 REST API & client route contracts
└── tasks.md             # Phase 2 output (/speckit-tasks command)
```

### Source Code (repository root) — additions & modifications only

```text
server/
├── package.json                          # MODIFIED: `seed:news` script + `sharp` dependency (the one approved addition)
├── src/
│   ├── app.ts                            # MODIFIED: mount createNewsRouter at /api/news
│   ├── constants/
│   │   └── enums.ts                      # MODIFIED: NEWS_PHOTO_MAX_LENGTH, NEWS_LIST_MAX_LIMIT, NEWS_FETCH_ERROR_CODES, NEWS_FETCH_WARNING_CODES, NEWS_IMAGE_MAX_DIMENSION, NEWS_IMAGE_MAX_PIXELS, NEWS_IMAGE_MAX_FRAMES, NEWS_IMAGE_TARGET_MAX_DIMENSION, NEWS_IMAGE_JPEG_QUALITY, NEWS_FETCH_DEADLINE_MS, NEWS_FETCH_RATE_PER_ADMIN, NEWS_FETCH_RATE_GLOBAL, NEWS_FETCH_MAX_CONCURRENT, NEWS_FETCH_DEDUP_TTL_MS, NEWS_URL_MAX_LENGTH
│   ├── middleware/
│   │   └── rateLimiter.ts                # UNCHANGED — relied upon: the existing global rate limiter covers news read endpoints (contracts §1)
│   ├── models/
│   │   ├── NewsItem.ts                   # NEW: title, summary, body, photo (data URL), date, sourceUrl, sourceKey, isExcerpt, createdBy, updatedBy
│   │   └── NewsAuditRecord.ts            # NEW: immutable audit records (data-model §2.2 schema)
│   ├── validators/
│   │   └── news.schema.ts                # NEW: newsCreateSchema, newsUpdateSchema, fetchPreviewSchema, newsListQuerySchema (cursor), sourceExistsQuerySchema
│   ├── services/
│   │   ├── news.service.ts               # NEW: CRUD, DTO mapping (-photo, +isNewest), canonical duplicate check, sharp photo decode/re-encode + ETag, audit writes
│   │   └── newsFetch.service.ts          # NEW: OG extraction + photo download over the DNS-pinned https transport, manual redirects, per-hop SSRF validation, deadline/rate controls, failure taxonomy
│   ├── routes/
│   │   └── news.routes.ts                # NEW: createNewsRouter (reads all roles; mutations/fetch admin-only)
│   └── seed/
│       ├── seed.ts                       # MODIFIED only to add the production refusal (ALLOW_PRODUCTION_DEMO_SEED=1 override); does not seed news
│       ├── newsSeed.ts                   # NEW: 5 supervisor posts + standalone idempotent insert-only seed command, keyed by canonical sourceKey
│       └── assets/news/
│           ├── news1.jpg … news5.jpg     # NEW: harvested primary photos (downscaled to the photo cap)
└── tests/
    └── news.test.ts                      # NEW: CRUD/RBAC/validation/photo route/fetch-preview (stubbed fetch)

client/
└── src/
    ├── App.tsx                           # MODIFIED: /news, /news/:id (all roles); /news/manage, /news/new, /news/:id/edit (admin)
    ├── types/
    │   └── index.ts                      # MODIFIED: NewsItem DTOs, NewsFetchPreview
    ├── constants/
    │   ├── ar.ts                         # MODIFIED: AR.news section + AR.nav.news
    │   └── enums.ts                      # MODIFIED: news fetch error/warning code mirrors
    ├── hooks/
    │   └── useNews.ts                    # NEW: list/detail fetching hooks (apiClient) + authenticated blob photo loading → object URLs
    ├── components/
    │   ├── navLinks.ts                   # MODIFIED: «الأخبار» item for all roles (Newspaper icon)
    │   ├── MobileBottomNav.tsx           # MODIFIED: generalized «المزيد» sheet; student primaries + sheet (research §6)
    │   ├── news/
    │   │   └── NewsCard.tsx              # NEW: card (full + compact variants), date chip, «أحدث خبر» marker
    │   └── student/
    │       └── HomeNewsBlock.tsx         # NEW: «أحدث الأخبار» home block (latest 3, fail-soft)
    ├── pages/
    │   ├── NewsListPage.tsx              # NEW
    │   ├── NewsDetailPage.tsx            # NEW: excerpt notice + «المصدر» line
    │   ├── NewsManagePage.tsx            # NEW (admin)
    │   ├── NewsFormPage.tsx              # NEW (admin): fetch panel + manual fields, create/edit
    │   └── StudentHomePage.tsx           # MODIFIED: append HomeNewsBlock after the all-work section
    └── __tests__/
        └── news.test.tsx                 # NEW: listing/detail/home block/dock sheet/form (MSW)
```

**Structure Decision**: Follow the existing per-resource layout exactly (model + validators + service + routes factory, mounted in `app.ts`), mirroring `notifications` for the router shape and `opportunities` for photo handling. The fetch integration is isolated in its own service so the CRUD service never touches the network.

---

## Phased Delivery Roadmap (`N-0` → `N-4`)

1. **Phase N-0 — Server Foundation (model, validators, CRUD, photo route)**:
   - Add `NewsItem` model + enums, `news.schema.ts` (Zod, Arabic messages, cross-field `isExcerpt` ⇒ `sourceUrl` rule, published length limits), `news.service.ts` (list with clamped `limit` and cursor paging, detail, create, update, delete, `source-exists` with `excludeId`, canonical duplicate check, photo handling via `sharp`: decode verification, dimension/pixel/frame limits, downscale + re-encode before storage, ETag serving with `max-age=0, must-revalidate` + `nosniff` + restrictive CSP), immutable audit records for create/update/delete (plus failed attempts at the route layer), and `news.routes.ts` with `requireRole('admin', 'dean', 'student')` on reads and `requireRole('admin')` on mutations; the global JSON parser (2 MB limit) bounds body size before parsing, and authentication + authorization run before any business logic or body use; mount in `app.ts`.
   - Server tests: role gating (dean/student mutations → `403`; non-active → `403`; unauthorized admin-endpoint request → `403`/`401` regardless of body; over-limit body → `413` from the parser), Arabic validation failures incl. length limits and the excerpt/source cross-field rule, ordering (incl. `_id` tie-break) + cursor paging (incl. malformed cursor → `400`), photo route (`200` bytes/content-type, `ETag`/`304`, cache/security headers, `404`), canonical duplicate-source flag (self excluded on update), stored-XSS payloads stored and returned as inert plain text, audit records written (incl. failure paths).
   - Gate: the full Constitution Principle V gate — `npm run lint`, `npm run typecheck` (both packages), server tests (`node --import tsx --test`), and client tests (Vitest + MSW) — all green before advancing.

2. **Phase N-1 — Link Fetch Service (`fetch-preview`)**:
   - Implement `newsFetch.service.ts` per research §2/§4: a **DNS-pinned Node `https`/`http` transport** (custom `lookup` returning only pre-validated addresses; injectable resolver as the test seam) with **manual redirect handling (max 3 hops)** and scheme/host/port + resolved-address validation before every request (page and photo), Facebook host allowlist + FB-CDN-only photo hosts, one overall deadline shared by page + photo fetches (`NEWS_FETCH_DEADLINE_MS`), 2 MB HTML / 5 MB photo caps, bounded OG tokenizer with entity decoding and control/bidi stripping, deterministic login-wall detection, photo decode/re-encode via the `sharp` pipeline, coded failures (`NOT_FACEBOOK` 400; `FETCH_BLOCKED`/`NO_DATA`/`TIMEOUT`/`NETWORK_ERROR` 422) and partial-success `warnings[]` (incl. `TITLE_MISSING`/`BODY_MISSING`/`PHOTO_INVALID`/`TITLE_TRUNCATED`); abuse controls: per-admin + global rate limits, concurrency semaphore, dedup cache (constants per data-model §1); fetched text always `isExcerpt: true`; summary derived from the body with the hard-truncate fallback.
   - Server tests with the resolver stubbed + fixture HTML for every taxonomy branch (incl. a redirect-to-non-Facebook fixture and a network-throw fixture); assert nothing is persisted by any preview call.
   - Gate: the full Constitution Principle V gate — `npm run lint`, `npm run typecheck` (both packages), server tests (`node --import tsx --test`), and client tests (Vitest + MSW) — all green before advancing.

3. **Phase N-2 — Reading Experience (listing, detail, home block, navigation)**:
   - Add `AR.news` strings, mirrored types, `useNews` hooks (incl. authenticated blob photo loading → object URLs held in the in-memory blob cache of research §1, with ETag revalidation through the API client), `NewsCard` (whole card is the link; 16/10 cover photo; `alt` = title), `NewsListPage` (cursor load-more — one page per «تحميل المزيد» activation until `nextCursor` is null; distinct Arabic error state with retry, separate from the empty state), `NewsDetailPage` (excerpt notice pinned under the title/date header per FR-016, conditional «المصدر» label, «كل الأخبار» back, line-break-preserving body), `HomeNewsBlock` appended to `StudentHomePage` (reserved-height skeleton while loading; hidden when empty/failing).
   - Navigation: `navLinks.ts` gains «الأخبار» for all roles; `MobileBottomNav` generalized — student primaries `['/home', '/opportunities', '/me/applications', '/me/profile']` + «المزيد» sheet with «لوحتي» + «الأخبار» + logout; the «المزيد» button and sheet rows carry specified active states on sheet routes; staff dock regression-checked (primaries, sheet contents, approvals badge unchanged). **Verify the admin 8-link desktop bar at 1280px in this phase**; the only pre-approved fallback if it wraps is spacing/typography adjustment — removing a link requires owner approval.
   - Client tests (MSW): listing order + single «أحدث خبر» marker, >50-item cursor traversal, a card rendered through the real blob/object-URL photo mechanism, date rendering, detail + excerpt notice on/off + placement, MSW 500 error states (listing + detail) distinct from empty states, home block renders 3 / skeleton / hides when empty, student dock sheet contains «الأخبار» with active states and opens/closes, staff dock unchanged.
   - Gate: the full Constitution Principle V gate — `npm run lint`, `npm run typecheck` (both packages), server tests (`node --import tsx --test`), and client tests (Vitest + MSW) — all green before advancing; 390px and 360px layouts verified in the `N-4` live pass.

4. **Phase N-3 — Admin Management UI (manage list + form with fetch panel)**:
   - Build `NewsManagePage` — rows with thumbnail, title, date, excerpt badge, and edit/delete actions (no search in v1), loading pages one at a time via «تحميل المزيد» cursor paging — and `NewsFormPage` (fetch panel: link field + «جلب البيانات» → preview fills the form + warnings shown, per the approved concept, with the client fetch-preview timeout set to `NEWS_FETCH_CLIENT_TIMEOUT_MS`, above the server deadline; manual fields incl. photo upload with client-side downscale reusing the cover-upload helper, date input, `isExcerpt` toggle, live character counters for title/summary/body; `source-exists` pre-submit duplicate warning with `excludeId` in edit mode; an unchanged photo is omitted from the submit payload — `photoUrl` is never submitted; save → navigate to manage with success toast; delete from edit page and manage list).
   - Client tests (MSW): fetch success fills form + excerpt flag on; fetch failure shows the Arabic taxonomy message and leaves manual entry intact; duplicate warning appears (and does not fire for the item's own unchanged link in edit mode); validation blocks incomplete/over-limit submit; non-admin roles never see management controls (and the API rejects them regardless — `N-0` tests).
   - Gate: the full Constitution Principle V gate — `npm run lint`, `npm run typecheck` (both packages), server tests (`node --import tsx --test`), and client tests (Vitest + MSW) — all green before advancing.

5. **Phase N-4 — Seed of the Five Posts & Final Verification**:
   - Author `newsSeed.ts` + `assets/news/news1–5.jpg` (harvested primaries, downscaled to cap) as a **standalone news-seed command separate from the demo seed**: matching by canonical `sourceKey`, **insert-only** (an existing item is never overwritten — zero content fields change on re-run), fail closed on multiple matches; each seeded body = the OG excerpt + a composed facts paragraph (reconciling the seed with the approved concepts, research §8); all five items `isExcerpt: true`, `createdBy` = seeded admin. **Re-verify each URL ↔ photo ↔ date pairing against the live post while authoring** (research §8). Quickstart documents backup + post-seed verification.
   - Run the full Principle-V gate (lint, typecheck, server tests, client tests) and the live Chrome walkthrough in [quickstart.md](./quickstart.md) (desktop 1440 + mobile 390×844 + a binding 360px step; listing/detail/home block/dock sheet/admin create via fetch + manual fallback; zero page errors; `scrollWidth == innerWidth`).
   - Gate: SC-001…SC-008 evidenced; delivery only after the walkthrough passes.

## Complexity Tracking

No Constitution violations exist; no complexity exemptions required.

**Conflicts & risks flagged (not silently resolved):**

1. **Spec draft language vs Clarify Q5-A** — the Specify draft described fetched content as an "unpublished draft" (US3, FR-007) while Q5-A forbids a persisted draft state. Resolved **in the spec** during Clarify (fetched data is form-only; save = publish); this plan follows the clarified spec. No residual conflict.
2. **Fetched full text is unattainable** — Facebook exposes only an OG excerpt without page access (research §3). The spec's "full post text on the detail page" (US2) is therefore satisfied for manual entries and for fetched entries only up to the excerpt + notice + source link (FR-016). If the supervisor later supplies the verbatim texts (or page access), admins can complete each item via edit and clear `isExcerpt` — no schema change needed.
3. **Seed pairing provenance** — the URL ↔ photo ↔ date pairing of the 5 seed items follows the concept-harvest order; the harvested mock was temporary and has been reverted, so the pairing MUST be re-verified against the live posts during `N-4` (a wrong «المصدر» link fails SC-006).
4. **Admin desktop bar capacity** — adding «الأخبار» takes the admin bar to 8 links; fit at 1440px was proven in the concept round, and the management entry was deliberately kept inside the section (research §7) to avoid a 9th item. Fit at 1280px MUST be verified in phase `N-2`; the **only** pre-approved fallback if it wraps is spacing/typography adjustment — removing any link from the bar requires the owner's explicit approval and must never be done silently.
5. **Dock regression surface** — generalizing `MobileBottomNav` touches the shipped staff dock; `N-2` includes explicit staff-dock regression tests so the student change cannot silently alter staff behaviour.
6. **Fetched photo size** — a post's original photo can exceed the ~1 MB data-URL cap; the design degrades to a `PHOTO_TOO_LARGE` warning + manual downscaled upload (research §4) rather than raising the storage cap, keeping news consistent with the audited cover limits.
