# Quickstart Verification: Profile Photo (الصورة الشخصية)

**Feature**: `003-profile-photo` | **Date**: 2026-11-30
**Companion docs**: `spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/api-contracts.md`

> Manual verification scenarios for the implemented feature, mirroring the feature-002
> quickstart format. Run against the local stack (scratch MongoDB + seeded demo data) unless a
> scenario says otherwise. Each scenario names the spec items it proves. **S3 is the binding
> SC-005 gate**: it re-measures the header live, with the exact method used for the plan's
> budget (research §8).

---

## Prerequisites

- Server and client running locally; browse as `http://localhost:5173` (the `127.0.0.1`
  origin is CORS-blocked by the API whitelist).
- Seeded demo accounts (password = `ADMIN_PASSWORD` from `server/.env`):
  `admin@mnu.edu.eg`, `medicine.dean@mnu.edu.eg`, `ahmed.student@mnu.edu.eg`.
- Test images on disk: one portrait ≥1000×1000, one **200×200** image (must be rejected),
  one **1000×400** photo and one **640×480** photo (both must be **accepted** — Goldfish M3),
  one WhatsApp-compressed portrait, one transparent PNG portrait, one phone photo with EXIF
  rotation (orientation 6), one HEIC file (must be rejected with the HEIC message), one
  animated GIF.
- For S3: a way to give the admin a very long name — rename the seeded admin's `fullName` in
  the scratch DB to «محمد عبد الرحمن إبراهيم حسن الشاذلي» for the measurement, then restore.
  Also: a way to force a **classic scrollbar** in the test browser (Goldfish C7) — launch
  Chromium on a long page with an injected `::-webkit-scrollbar { width: 17px }` +
  `overflow-y: scroll` stylesheet so the layout viewport is `innerWidth − 17`; plus one
  manual pass in Chrome on Windows, recorded in the phase report.

## S1 — Upload with circular crop (US1, FR-001…FR-003, SC-001)

1. Log in as the student; open «حسابي» → profile page.
2. In the photo card, choose the large portrait. The crop dialog opens with the photo behind a
   circular mask.
3. Drag to re-centre the face; zoom with the slider; save with «حفظ الصورة».
4. **Expect**: the dialog closes; the profile card, the header user block, and the dock-context
   identity all show the cropped photo immediately (no reload); the visible region matches the
   circle chosen in the dialog; total time from save to visible photo is a few seconds (SC-001).
5. **SC-001 protocol (Goldfish m8)**: the under-1-minute claim is measured, not impression —
   mid-range Android phone (or the 390px emulation for the desktop runs), local network,
   photo = a ~3000×4000 JPEG (~3 MB), timing from file-chosen to the photo visible in the
   header, **median of 3 runs**, at least one run performed one-handed with touch (drag +
   slider). Record the three times in the phase report.
6. Repeat the upload with the **EXIF-rotated phone photo** (orientation 6). **Expect**: the
   saved avatar is **upright** (Goldfish M4 — the client normalises orientation at decode).
7. Repeat with the **animated GIF**. **Expect**: the saved avatar is a static image of the
   GIF's first frame (M10).
8. On a physical Android phone (manual gate item, M17): open the crop dialog and **pinch** to
   zoom around an off-centre point. **Expect**: the point under the fingers stays fixed (no
   drift), the page behind does not scroll, and the saved crop matches the framed view.

## S2 — Minimum size and invalid files (Q5-B, FR-003, US1-8; Goldfish M2/M3/M19)

The remediated rule (research §4): the **shorter side ≥ 256** passes; the minimum is enforced
**client-side** (the server never sees the source); the server enforces the fixed 512×512
canvas it receives.

1. In the same photo card, choose the **200×200** image.
2. **Expect**: an Arabic rejection («الصورة صغيرة جداً — اختر صورة أكبر») appears and the crop
   dialog **never opens**; the current photo (from S1) is unchanged.
3. Choose the **1000×400** photo, then (after saving or cancelling) the **640×480** photo and
   the WhatsApp-compressed portrait. **Expect**: the crop dialog **opens** for each — all
   three satisfy the rule (M3 regression checks).
4. Choose the **same 200×200 file again** after the rejection. **Expect**: the rejection
   fires again (the file input was reset — re-choosing the same file works, m11).
5. Choose a non-image file renamed to `.jpg`. **Expect**: the Arabic unreadable/unsupported
   message; nothing changes.
6. Choose the **HEIC** file. **Expect**: the specific message «صيغة HEIC غير مدعومة — حوّل
   الصورة إلى JPG وحاول مجدداً»; nothing changes (M19).
7. Call `PUT /api/auth/me/photo` directly with a data URL whose image is **not** 512×512
   (e.g. 256×256). **Expect**: `400` «أبعاد الصورة غير صحيحة — أعد قصّ الصورة وحاول مجدداً»
   — this fixed-canvas rule is the server's real guarantee (M2). Also call it with a data URL
   longer than 300,000 characters. **Expect**: `400` «صيغة الصورة غير مدعومة» (M11).

## S3 — Header fit, measured (SC-005, FR-007, US2) — BINDING GATE

1. With the admin renamed to the very long name (Prerequisites) and a photo uploaded, log in
   as admin at viewport **1440×900**. Measure: `document.documentElement.scrollWidth ===
   window.innerWidth`; all 8 nav links, the user block (avatar + name), the divider, and the
   labelled logout sit on **one row**; the name is ellipsised, not wrapped. Hover the user
   block: the `title` shows the **full** name (m9).
2. Repeat at **1280×800**. Same expectations; the name cap is narrower (112px) and a typical
   name (rename to «أحمد محمد السيد» and re-measure) shows **in full**.
3. **Classic-scrollbar pass (Goldfish C7 — binding)**: repeat steps 1–2 with the forced
   classic scrollbar (Prerequisites) on a long page. Measure against the **layout** viewport:
   `document.documentElement.scrollWidth === document.documentElement.clientWidth` and the
   bar still sits on one row with zero overflow at both widths. Record also the one manual
   Windows Chrome pass result in the phase report.
4. Spot-check **1536×864** and **1920×1080** (Goldfish M5): one row, zero overflow (the
   residual only widens past 1440 by the padding formula, research §8).
5. **Owner decision A behaviour (Goldfish C8/m12)**: at **1279px**, **1100px**, and **1024px**
   widths, assert the other half of the rule: the name is **absent** at all three widths, the
   avatar-only block is **present** and still links to the profile page, and the bar is no
   worse than the pre-feature bar at the same width (the sub-≈1140px tightness is the recorded
   pre-existing condition — the feature must not add to it). Together with steps 1–2 this
   proves the full A rule: **name present ≥1280, name absent 1024–1279, avatar present at
   every width, no overflow anywhere** (including the step-3 forced-scrollbar pass).
6. Restore the admin's original name. Screenshot all widths for the phase report.

## S4 — Mobile bars (FR-017, FR-008, SC-005)

1. Student at **390×844** and **360×740**: brand zone, bell, avatar block, and labelled logout
   fit with no horizontal scroll (`scrollWidth == innerWidth`); tapping the avatar opens the
   profile page.
2. Admin at 360: same fit without the bell. Dean at 390: same.

## S5 — Lists and platform-wide identity (Q2-B, Q3-B, FR-014, FR-015, US3)

1. As admin, open «المتطوعون»: the S1 student shows his photo; students without photos show
   coloured initials; the same student shows the **same initials + colour** in his own header
   after his photo is removed (S7) — colour/initials consistency across surfaces.
2. Open an opportunity's applicants list (manage page) and its live page: applicant rows show
   photos/initials.
3. As the dean, open an **all-faculty** opportunity's applicants/live list containing a student
   from another faculty who has a photo: the dean sees the **real photo** (Q3-B), while the
   list's membership still follows the existing scoping rules.
4. Inspect the network payloads for the three lists: no `data:image` substring anywhere; each
   row carries only **versioned** `photoUrl`/`hasPhoto`-style references (`?v=` present).
5. At **360px** width (Goldfish M24), open the applicants list and the live-attendance list
   on a phone-sized viewport: **no horizontal scroll** (`scrollWidth == innerWidth`), names
   and actions remain usable with the avatar column present.
6. Open the crop dialog at **360×640** (Goldfish M15): «حفظ الصورة» is visible **without
   scrolling the dialog**; the footer stays pinned.

## S6 — Moderation round-trip (Q1-A, FR-018, FR-004, SC-004)

1. As admin, from the Volunteers list row actions, remove the student's photo (confirm in the
   dialog). **Expect**: the row falls back to initials immediately.
2. As the student: a «تمت إزالة صورتك الشخصية» notification is in the bell, **and** the
   profile page shows the removal banner, **and** the header avatar carries the gold pending
   dot (M20). Dismiss the banner; reload — it stays dismissed and the dot is gone.
3. As admin, remove the **dean's** photo **from the admin user-management list** (the
   `GET /api/users` surface — the dean's row there; Goldfish C2) (dean given a photo first).
   As the dean (no bell): the profile page banner **and** the header dot are visible — the
   notice reached a staff account.
4. **Notice survives an upload (M1)**: as the dean, upload a new photo **without** dismissing
   the banner. **Expect**: the banner and the dot are **still** present (the upload did not
   clear the notice). Then dismiss it explicitly; reload — gone.
5. **Version conflict (M1)**: note a user's `photoVersion` from a list payload; have that
   user replace their photo (version increments); then call
   `DELETE /api/users/<id>/photo` with the **stale** `expectedPhotoVersion`. **Expect**:
   `409` «تم تغيير الصورة منذ عرضها…», the **new** photo untouched, and a
   `version_conflict` audit record.
6. **Identical re-upload blocked (M7)**: as the student whose photo was removed in step 1,
   re-upload the **identical** image with the identical crop. **Expect**: `400` «هذه الصورة
   أزالها المشرف سابقاً — اختر صورة مختلفة»; a different photo uploads normally.
7. As the dean, attempt `DELETE /api/users/<student-id>/photo` directly. **Expect**: `403`,
   the photo untouched.
8. Check the audit records: both removals, the forbidden attempt, and the version conflict
   are recorded (`moderate_remove_photo` with `success` / `forbidden` / `version_conflict`
   results; the successful removals carry `removedPhotoHash`).

## S7 — Own removal with confirmation (Q4-A, FR-004, US4)

1. As the student (photo present from S1 — re-upload if S6 removed it), open the profile page
   and press «إزالة الصورة». **Expect**: a confirmation dialog appears first.
2. Cancel it. **Expect**: nothing changes — photo still present in the card and header.
3. Repeat and confirm. **Expect**: the card, header, and every list now show initials; no
   removal banner appears on the profile page (the banner is moderation-only).

## S8 — Staff profile access and the «دورك» line (FR-005, FR-006, US5)

Verify the research §11 per-role content matrix cell by cell (Goldfish M21):

1. As the dean, tap the header avatar → the profile page opens showing the photo card, the
   account card with «دورك: عميد / منسق كلية» and his faculty (in the account card — its one
   placement), and the password section — and **no** student-only sections (interests,
   activities, academic identifiers, hours/certificate blocks).
2. As admin: same, with «دورك: مسؤول النظام» and **no** faculty line.
3. As the student: the profile page is unchanged in structure from before the feature, plus
   the photo card and the «دورك: متطوع» line; the dock «حسابي» item still lands here.

## S9 — Photo route discipline (FR-011…FR-013, SC-002)

1. `GET /api/users/<student-id>/photo` with the student's token → `200 image/jpeg` with an
   `ETag`, `Cache-Control: private, no-store`, and `Vary: Authorization` (M8); repeat with
   `If-None-Match` → `304`. After the student replaces his photo, the payload's `photoUrl`
   carries the **new version** (`?v=` incremented) and the old ETag no longer matches (fresh
   bytes served) — in an already-open second tab, navigating re-renders the header with the
   **new** photo, never the stale one (C1).
2. The same route **without** a token → `401`; with a pending account's token → `403`.
3. **Q3-B breadth, demonstrated (Goldfish m14)**: with an **unrelated** student's token,
   fetch another student's photo by direct id → `200` (the intended platform-wide identity);
   with the **dean's** token, fetch a student from **another faculty** by direct id → `200`
   photo bytes — while the same dean's request for that student's **record** (any non-photo
   endpoint) still returns `404` (the Amendment A1 boundary: bytes only).
4. **Disabled target (M6)**: disable a user who has a photo (admin user management), then
   fetch their photo with any active token → `404` «الصورة غير موجودة». Also: disable a
   **logged-in** user mid-session → their very next API request is `403` (m13 — the gate
   re-reads the DB per request). Re-activate afterwards.
5. Session payloads (`/api/auth/me`, login) contain `photoUrl`/`hasPhoto`/`photoVersion` and
   never `data:`.
6. Time from login to the header showing the photo is effectively immediate on a warm cache
   (SC-002: no perceptible initials flash after the first load).
7. **Avatar failure state (M22)**: with a list open, go offline (or remove a row's photo from
   another session) and trigger the fetch. **Expect**: the row shows the initials rendering —
   never a broken image or an empty circle.

## Cleanup

- Restore the seeded admin's original `fullName` if S3 renamed it.
- Re-running the seed resets all photos to none (initials state) — expected; the seed itself
  is unchanged by this feature.
