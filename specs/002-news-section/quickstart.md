# Quickstart & Verification Guide: News Section («الأخبار»)

**Feature**: `002-news-section`
**Date**: 2026-11-30
**References**: [spec.md](./spec.md), [data-model.md](./data-model.md), [contracts/api-contracts.md](./contracts/api-contracts.md)

---

## 1. Prerequisites & Environment Setup

- **Node.js**: v22+ (the fetch-preview service uses Node's built-in `https`/`http` with DNS pinning — no extra packages for transport; `sharp` is installed with the server dependencies).
- **MongoDB**: Local instance or Atlas connection string (same as the platform baseline).
- **Server Environment (`server/.env`)**: unchanged from the platform baseline (`PORT`, `MONGO_URI`, `JWT_SECRET`, `CLIENT_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`). The news feature introduces **no new environment variables**; outbound access to `facebook.com` / `*.fbcdn.net` from the server is required only for the admin's fetch-from-link action (the platform itself runs fully without it via manual entry).
- **Client Environment (`client/.env`)**: unchanged (`VITE_API_URL`).

---

## 2. Install, Seed & Run Commands

```powershell
# 1. Install dependencies (includes the feature's one approved addition: sharp, server only)
npm --prefix server install
npm --prefix client install

# 2. Seed the demo database (demo data only — NOT the news content)
npm run seed

# 3. Seed the 5 supervisor news posts — standalone, idempotent, INSERT-ONLY command.
#    Safe to re-run: items already present (matched by canonical source key) are
#    never overwritten, so admin edits to seeded items survive a re-run.
npm --prefix server run seed:news

# 4. Start both server and client in development mode
npm run dev
```

> **Production note**: the demo seed (`npm run seed`) refuses to run with `NODE_ENV=production` unless the environment variable `ALLOW_PRODUCTION_DEMO_SEED=1` is set — never use it for news. To load the launch news in production: (1) back up the database, (2) run `npm --prefix server run seed:news` against the production database, (3) verify per the post-seed check below.

### Post-Seed Verification (after `seed:news`)

1. Open «الأخبار» as any member → exactly the 5 items below are present, newest first, each with its photo.
2. Open each item → its «المصدر» link equals the supplied Facebook URL for that post (SC-006).
3. Re-run `seed:news` → the command reports all 5 already present and changes nothing (insert-only).

### Seeded News Content (after `npm --prefix server run seed:news`)

| # | Date | Item | Source |
| --- | --- | --- | --- |
| 1 | 2026-11-15 | قافلة طبية شاملة وفحوصات مجانية | `facebook.com/share/p/1JSGmP8dew/` |
| 2 | 2026-10-25 | معرض «أيادي مصر» للمنتجات التراثية والحرفية | `facebook.com/share/1A1bE8R9BR/` |
| 3 | 2026-10-05 | فعاليات اليوم العالمي للقلب | `facebook.com/share/152BGEFJhse/` |
| 4 | 2026-11-14 | فعاليات اليوم العالمي لمرض السكري | `facebook.com/share/p/1AVcv5pfRD` |
| 5 | 2026-11-19 | ملتقى «الاستخدام الآمن للتكنولوجيا والذكاء الاصطناعي» | `facebook.com/share/p/1A9ewi6Kun` |

All five are published, carry their real harvested photo, and are flagged `isExcerpt: true`. Each body = the reachable OG excerpt **plus a composed facts paragraph** (date/place/facts from the post metadata — see research §8), so each detail page shows the excerpt notice with its «المصدر» link.

---

## 3. Mandatory Per-Phase Verification Gate (Principle V)

Every implementation phase (`N-0` through `N-4`) MUST pass all four commands with zero errors before advancing:

```powershell
# 1. Lint check (ESLint across server and client)
npm run lint

# 2. Strict TypeScript check (tsc --noEmit in server and client)
npm --prefix server run typecheck
npm --prefix client run typecheck

# 3. Backend integration test suite (Node test runner via tsx) — includes tests/news.test.ts
npm --prefix server test

# 4. Frontend unit & integration test suite (Vitest + Testing Library + MSW) — includes __tests__/news.test.tsx
npm --prefix client test
```

---

## 4. End-to-End Validation Walkthrough Scenarios

### Scenario 1: Reading the News as a Student (`FR-001`–`FR-006`, `SC-001`, `SC-002`, `SC-006`)
1. Log in as a student and open «الأخبار» from the desktop navbar.
2. Verify the 5 seeded items appear newest first (19 → 15 → 14 نوفمبر, then أكتوبر), each card showing a photo, an `ar-EG` date chip, a title, and a summary; exactly the first card carries «أحدث خبر».
3. Open the medical-caravan item → verify the detail page shows the full-width photo, the date `١٥ نوفمبر ٢٠٢٦`, the body, the excerpt notice «هذا مقتطف من الخبر — التفاصيل الكاملة في المصدر», and a «المصدر» link equal to the supplied Facebook URL.
4. Go back via «كل الأخبار» → verify you return to the listing (article reached in ≤ 2 taps from the desktop nav, the home block, or the listing itself — SC-001).
5. Open `/news/<random-id>` directly → verify the Arabic not-found state, not another item.
6. **SC-001 mobile measurement**: on a phone, start from a **non-home** page (e.g. «الفرص»), open the dock's «المزيد» sheet → tap «الأخبار» → tap an article: verify this path is 3 taps, as SC-001 states honestly.
7. With more than 50 items published (create test items as admin), verify «تحميل المزيد» loads one page per click and keeps loading older items in order (cursor traversal) until the oldest item is reachable, and the «أحدث خبر» marker stays on the single newest item throughout.
8. Create an item dated **tomorrow** as admin → verify it is visible immediately, sorts first, and carries the «أحدث خبر» marker (future-dated items are accepted as entered, FR-001/Edge Cases).

### Scenario 2: Home Block & Mobile Dock (`FR-020`, `FR-021`, `SC-007`)
1. As a student, open `/home` → verify the «أحدث الأخبار» block appears **after** the work sections with the latest 3 items and a «كل الأخبار» link; open one item from the block.
2. On a 390×844 viewport, verify the dock shows 4 primaries + «المزيد»; open «المزيد» → verify the sheet contains «لوحتي» and «الأخبار» and the logout row; navigate to «الأخبار» from the sheet and verify the listing stacks in one column with dates visible and `scrollWidth == innerWidth`. While on «الأخبار», re-open the sheet → verify «الأخبار» is highlighted and the «المزيد» button shows its active state.
2b. **360px binding check**: repeat the listing + detail verification at a **360px** viewport width (the feature's binding criterion, FR-019/SC-007) → no horizontal scrolling, dates visible, card photos at 16/10. Also open the admin **management form** (`/news/new`) at 360px → all fields, counters, and the fetch panel remain fully usable with no horizontal scrolling (SC-007 covers the management form).
3. As a dean/admin on mobile, verify the staff dock is unchanged (same primaries, approvals badge, «الأخبار» inside the existing «المزيد» sheet).
4. Delete all news items as admin (or use a fresh DB) → verify the home block disappears entirely and the listing shows the Arabic empty state.

### Scenario 3: Admin Publishes via Facebook Link Fetch (`FR-007`–`FR-011`, `SC-003`, `SC-004`)
1. Log in as admin, open «إدارة الأخبار» from the listing header, then «إضافة خبر».
2. Paste one of the supplied Facebook post links and press «جلب البيانات» → verify the form is pre-filled (photo preview, title, derived summary, body) with the excerpt flag ON, and that **nothing** appears in the public listing yet. If the post exposes no machine-readable date, verify the date field is flagged missing (`DATE_MISSING`) and pick the date manually before saving — this is the expected path for posts whose date is only displayed on Facebook (research §2).
3. Edit the summary, save → verify the item is now published at the correct date position.
4. Repeat with a non-Facebook link (e.g. `https://example.com/post`) → verify the Arabic `NOT_FACEBOOK` rejection and that the form remains intact.
5. Repeat with a Facebook link while offline / for a login-walled post → verify the Arabic failure message, zero items created, and that manual entry in the same form still completes and publishes successfully.

### Scenario 4: Manual Management, Duplicate Warning & Excerpt Flag (`FR-012`–`FR-016`, `SC-005`)
1. As admin, create an item fully manually (title, date, uploaded photo, summary, body, source link) → verify it publishes immediately (no draft step) and appears in the listing.
2. Submit the form with a missing required field → verify Arabic validation names the field and nothing is saved.
3. Create another item reusing the same source link → verify the duplicate-source warning appears (pre-submit via `source-exists`) and the item is created only after confirmation.
4. Edit a published item's title → verify card and detail both update. Delete an item after confirmation → verify it leaves the listing and its detail URL returns the not-found state.
5. As a dean and as a student, attempt `POST`/`PATCH`/`DELETE /api/news…` and `POST /api/news/fetch-preview` directly (e.g. via curl with their tokens) → verify every attempt is rejected `403` by the server.

### Scenario 5: Photo Serving & Payload Discipline (`research §1`, `SC-002`, `SC-008`)
1. Load the listing and inspect the `GET /api/news` response → verify no item carries `photo` or `body`, only `photoUrl` and the `isNewest` flag (on exactly one item).
2. In the browser, verify card photos actually render — they are loaded through the authenticated API client as blobs and shown as object URLs (a bare `<img src>` to the photo route cannot work, research §1).
3. Request `GET /api/news/:id/photo` with a token → verify the image bytes and content type, `Cache-Control: private, max-age=0, must-revalidate`, `X-Content-Type-Options: nosniff`; repeat with the returned `ETag` in `If-None-Match` → verify `304`.
4. Replace an item's photo as admin → reload the listing → verify the **new** photo shows immediately (no stale cache). Delete the item → verify its photo route returns `404`.
5. Request the photo route without a token → verify `401` (news photos are members-only, unlike opportunity covers).
6. Run the full gate from §3 → verify zero failures across lint, typecheck, server tests, and client tests.
