# Implementation Plan: Profile Photo (الصورة الشخصية)

**Branch**: `phase5-student-home-i-overlay` | **Date**: 2026-11-30 | **Spec**: `specs/003-profile-photo/spec.md`
**Input**: Feature specification from `specs/003-profile-photo/spec.md` (Clarify complete: Q1-A moderation, Q2-B extended surfaces, Q3-B platform-wide photo identity, Q4-A remove confirmation, Q5-B minimum image size)

## Summary

Every user (student, dean, admin) can upload **one** personal photo from the profile page,
framing it with an Instagram/Facebook-style **circular crop** (pan + zoom) before saving. The
photo is stored on the `User` record in MongoDB as a server-processed data URL — 256×256 JPEG
produced by the `sharp` pipeline extracted from feature 002 — and is served only through an
authenticated ETag photo route, rendered client-side via the shared authenticated blob cache
(never an `<img src>`, never bytes inside a JSON payload). The header's role label is replaced
by a **user block** (avatar + the user's name) that navigates to the profile page; the role
moves into the profile page as a «دورك: …» line. Per the Clarify resolutions, avatars also
appear in the Volunteers list, opportunity applicants and live-attendance lists (Q2-B); any
active member may view any user's photo (Q3-B, formalised as Constitution Amendment A1
v2.0.0); an admin may remove any user's photo — version-targeted, audited, with the user
informed via a Notification record, a profile-page notice, and a header-avatar pending
indicator (Q1-A); removing one's own photo asks for confirmation first (Q4-A); and the crop
flow rejects sources whose shorter side is below **256px** (Q5-B, rule remediated in
research §4). Photo references are **versioned** (`?v=<photoVersion>`), so a replaced or
removed photo can never linger in an open client. Users without a photo render as
deterministic coloured initials everywhere. The header fit at 1280/1440 (SC-005) is solved
with measured pixel arithmetic — recomputed against a 17px classic-scrollbar reserve — and a
breakpoint rule (Design Decision 1) — **no new dependency is added anywhere in this
feature.**

## Technical Context

**Language/Version**: TypeScript (strict) — server (Node.js + Express + Mongoose), client (React + Vite)
**Primary Dependencies**: existing only — `sharp` (server, added by 002, reused via extraction), React, Tailwind. **No new dependencies** (the crop UI is built in-house, research §3)
**Storage**: MongoDB — `User.photo` (data-URL string, default `''`, `select: false`) + maintained `User.hasPhoto` flag + `User.photoVersion` counter + `User.photoRemovedNoticeAt`; new `ProfilePhotoAuditRecord` collection; one new `Notification.type` value. No other schema changes
**Testing**: backend tests via `node --test` executed through `tsx` + frontend Vitest suite (baselines after 002: server 264, client 217 — both must stay green; the client suite's documented parallel-load flake is re-run standalone per file, never counted as a failure or a pass without the standalone re-run)
**Target Platform**: existing web app (Vercel client + Railway server); desktop ≥1024px and mobile 360–430px widths are binding surfaces
**Project Type**: web (existing `client/` + `server/` in this repo)
**Performance Goals**: header and list renders issue no per-row photo requests beyond the shared blob cache; list DTO photo resolution is one batched `User` query per list regardless of row count; a replaced photo is visible on the next render via ETag change (no stale cache)
**Constraints**: Arabic-first RTL UI; all strings in `client/src/constants/ar.ts`; photo bytes never in JSON payloads (FR-012); SC-005 header fit (one row, zero overflow, 1440 **and** 1280, longest names); FR-017 mobile fit (360px); the global status gate (non-active → 403) is inherited, not re-implemented
**Scale/Scope**: 5 endpoints (3 own-photo, 1 bytes route, 1 moderation), 2 model changes + 1 new model + 1 enum value, 4 DTO surfaces extended, 1 shared server extraction + 1 shared client extraction, 1 new dialog + 1 shared component; phases P-0…P-4

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Compliance |
|---|---|
| **I. TypeScript Strictness & Code Quality** | All new server/client code is strict-typed (DTO fields added to the shared client `types` mirror in the same phase that adds them server-side); the `image.service.ts` / `photoBlobCache` extractions are behaviour-preserving refactors guarded by the full 002 test suites; lint + strict typecheck are part of every phase gate. No `eval` / `new Function` anywhere (standing codebase invariant). |
| **II. Arabic-First Experience** | Every new string (crop dialog, profile card, banner, moderation actions, error messages, notification title/body) is Arabic and centralised in `client/src/constants/ar.ts` (server messages follow the existing Arabic `AppError` pattern); the UI is RTL-native; initials rendering handles Arabic names (code-point-safe first letters). |
| **III. Role-Based Access & Faculty Data Isolation** | Own-photo endpoints act on `req.user.id` only — no target parameter exists to abuse. Moderation removal is admin-only, server-enforced via the route-layer wrapper (research §10). The Q3-B photo route authorises any active member for any user id — **under Constitution Amendment A1 (v2.0.0, 2026-11-30)**, which adds a scoped Principle III carve-out for profile-photo bytes only, adopted through the constitution's own Governance procedure (explicit proposal, MAJOR version bump, Sync Impact Report) on the owner's recorded Clarify decision. It changes no list membership, scoping, or faculty isolation rule anywhere (spec FR-015 + research §7); non-active requesters are rejected by the global status gate and non-active **targets** are unservable (404). Dean manage-scope and all existing RBAC are untouched. |
| **IV. Data Integrity & Safe Operations** | One photo per user, replaced atomically; the record only ever holds pipeline output (decode-verified, re-encoded, EXIF-stripped, size-capped) — the same integrity posture as opportunity covers and news photos. Moderation removal performs photo-clear + notice timestamp + Notification + audit as one all-or-nothing operation (single-document conditional atomic update + compensation — the mechanism is named in data-model §6, invariant 3, since the codebase has no transactions). Every photo event that reaches routing (including failed attempts and RBAC-forbidden ones) is audit-recorded; status-gate rejections are the one recorded exception (FR-019). No destructive operation lacks a confirmation (own removal Q4-A; moderation removal confirmed in its UI too). |
| **V. Incremental Delivery with Verification Gates** | Five phases (P-0…P-4), each independently gated: lint + strict typecheck + full server tests + full client tests all pass before the phase is declared done, plus the phase's own acceptance checks; the header fit and the mobile bar are verified **live with measurements** in P-4 (Playwright: `scrollWidth == innerWidth` at 1440/1280/390/360 with a long-named admin), mirroring 002's T069 walkthrough. No GitHub push without the owner's explicit order. |

**Result**: PASS — no violations. The single deliberate authorisation widening (Q3-B photo
route) is covered by **Constitution Amendment A1 (v2.0.0)**, adopted formally in the same
Goldfish-remediation commit that updated this plan — the check no longer rests on a Clarify
answer alone (Goldfish C3).

## Project Structure

### Documentation (this feature)

```text
specs/003-profile-photo/
├── spec.md              # Feature specification (Specify + Clarify complete)
├── plan.md              # This file
├── research.md          # Phase 0 research: pipeline reuse, crop decision, minimum-size rule, measured header budget
├── data-model.md        # Phase 1 design: User fields, audit record, DTO contracts
├── contracts/
│   └── api-contracts.md # Phase 1 design: the 5 endpoints + extended payloads
├── checklists/
│   └── requirements.md  # Spec quality checklist (16/16 after Clarify)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
server/src/
├── models/
│   ├── User.ts                        # + photo, + hasPhoto, + photoVersion, + photoRemovedNoticeAt
│   ├── Notification.ts                # + 'profile_photo_removed' type value
│   └── ProfilePhotoAuditRecord.ts     # NEW — 002 audit pattern
├── services/
│   ├── image.service.ts               # NEW — shared sharp core extracted from news.service
│   ├── news.service.ts                # refactored onto image.service (behaviour-identical)
│   ├── profilePhoto.service.ts        # NEW — avatar pipeline, own-photo ops, moderation, attachApplicantPhotos
│   ├── auth.service.ts                # serializeUser + photoUrl/hasPhoto/photoRemovedNoticeAt
│   ├── notification.service.ts        # + notifyProfilePhotoRemoved
│   ├── volunteer.service.ts           # list/profile DTOs + photoUrl/hasPhoto (existing batch query extended)
│   ├── opportunity.service.ts         # applicants DTO via attachApplicantPhotos
│   └── checkin.service.ts             # live attendees DTO via attachApplicantPhotos
├── validators/
│   └── profilePhoto.schema.ts         # NEW — photo payload schema (mirrors news photo schema)
└── routes/
    ├── auth.routes.ts                 # PUT/DELETE /me/photo, POST /me/photo-removal-notice/dismiss
    └── users.routes.ts                # GET /:id/photo (bytes), DELETE /:id/photo (admin)

client/src/
├── constants/ar.ts                    # + profile photo / crop / banner / moderation strings
├── types/index.ts                     # PublicUser + list DTO photo fields
├── utils/
│   ├── photoBlobCache.ts              # NEW — extracted from hooks/useNews.ts (shared cache + fetch)
│   ├── avatar.ts                      # NEW — initials + name-hash colour (pure, unit-tested)
│   └── cropGeometry.ts                # NEW — pure crop math (unit-tested)
├── hooks/
│   ├── useNews.ts                     # re-pointed at photoBlobCache (behaviour-identical)
│   └── usePhotoBlob.ts                # NEW — shared blob hook for Avatar
├── components/
│   ├── Avatar.tsx                     # NEW — photo (blob) or initials; sizes for header/lists/profile
│   ├── AvatarCropDialog.tsx           # NEW — circular crop (drag + slider/wheel/pinch zoom)
│   ├── Navbar.tsx                     # role span OUT; user block IN (Decision 1); mobile block
│   └── profile/
│       └── ProfilePhotoCard.tsx       # NEW — photo card for the profile page (all roles)
├── pages/
│   ├── StudentProfilePage.tsx         # becomes the all-roles profile page (role-aware sections)
│   ├── VolunteersPage / components/volunteers/VolunteersTable.tsx   # row avatars + admin moderation action
│   ├── DeansPage.tsx                      # user-management rows: avatar + moderation action, all roles (C2)
│   ├── VolunteerProfilePage.tsx       # header avatar + admin moderation action
│   └── components/opportunities/ApplicantsModal.tsx, LiveAttendeesTable.tsx  # row avatars
└── App.tsx                            # /me/profile moves to the all-roles route group
```

**Structure Decision**: existing web structure, no new top-level folders. The two extractions
(`image.service.ts`, `photoBlobCache.ts`) follow the codebase's established service/util
layout and are the only refactors; everything else is additive.

## Design Decisions (from research.md)

1. **Header user block — FITS WITH BREAKPOINT (measured, research §8).** The role span
   (122px incl. margin at ≥1280) is removed; in the same slot sits the user block: margin 12
   (1280–1439) / 24 (≥1440) + avatar 32 + gap 8 + name (`text-sm` bold, `truncate`)
   hard-capped by `max-w` — **112px at 1280–1439, 180px at 1440–1535, 200px at ≥1536** —
   against budgets **recomputed net of a 17px classic-scrollbar reserve** (Goldfish C7):
   at 1280 block 164 ≤ 168.7 (residual +4.7); at 1440 block 244 ≤ 248.7 (+4.7); at ≥1536
   block 264 ≤ 268.7 (+4.7, row derived from the padding formula, research §8). A typical
   Arabic name (107px measured) shows in full even at 1280; only long names ellipsise
   (US2-4); the block link carries the full name as `title`/`aria-label` (m9).
   The name renders **≥1280px only** (`hidden xl:block`); at 1024–1279 the block is
   avatar-only (that range is tight even today — the swap reduces its load by ~66px), and the
   mobile bar is avatar-only too (measured fit at 360: block 40 ≤ 55.69 free, research §9).
   **This breakpoint is the final design, by owner decision A (2026-11-30)** closing Goldfish
   critical C8: the owner amended the spec's Recorded Constraint (whose original wording
   forbade dropping the name) after the remediation arithmetic proved the name cannot fit at
   1024–1279 — the bar itself fits only from ≈1140px today, and even the avatar-only block
   overflows at 1024px net of the scrollbar reserve (research §8). Minor m12 is resolved by
   the same decision: FR-009 is scoped to ≥1280px for the name, and the sub-≈1140px tightness
   is a recorded pre-existing condition this feature must not worsen (verified in quickstart
   S3 step 5).
   The block is a link to `/me/profile` at every width and role; the role label leaves the
   header at **all** widths; the dean's faculty leaves with it and is shown on the profile
   page beside the «دورك» line. No nav link, the logout label, or the brand zone changes.
   **Live re-verification is a P-4 gate task**, not a hope: Playwright measurements with a
   long-named admin at 1440/1280 **with a forced classic scrollbar** (research §8), a
   1536/1920 spot check, a manual Windows Chrome confirmation, and 390/360 screenshots.
2. **Pipeline reuse by extraction** (research §1): the `sharp` decode-verify/re-encode core
   moves to `image.service.ts`; news consumes it unchanged in behaviour (its format gate is
   a per-feature option — news still rejects GIF). Avatar transform: first frame only
   (animated inputs, M10) → EXIF-rotate → cover-resize **256×256** → flatten white → JPEG
   q82; caps: upload ≤ 300,000 chars (pinned, M11), stored ≤ 200,000 chars; input limits
   shared with news (8192px / 40MP / 100 frames).
3. **Crop UI in-house, zero new dependencies** (research §3): `AvatarCropDialog` (circular
   mask; drag pan; slider + wheel + pinch zoom) over the pure, unit-tested `cropGeometry`
   module; output is a white-filled 512×512 JPEG data URL; the server is the authority over
   the stored form (Decision 2) — the fixed canvas, the caps, the re-encode — while the
   source minimum is the client's rule, stated honestly (Decision 4).
4. **Q5-B minimum source = 256px on the shorter side, with a numeric zoom cap** (research
   §4, remediated per Goldfish M2/M3): the inscribable square must be ≥ the stored 256px —
   1000×400, 640×480 and WhatsApp-compressed photos pass, 200×200 fails — and the crop zoom
   is capped per-image at `min(shorterSide/256, 4)` so the stored avatar is never upscaled.
   Enforced **client-side only**, stated honestly: the server never sees the source; it
   enforces the fixed 512×512 canvas it receives.
5. **Moderation notice = Notification record + profile banner + header indicator**
   (research §5): new `profile_photo_removed` notification type (visible in the student
   bell), `User.photoRemovedNoticeAt` driving a dismissible profile-page banner (reaches
   dean/admin, who have no bell), **and** a gold dot on the header avatar while the notice
   is pending (M20). The flag is authoritative and clears **only** on explicit dismissal —
   a later upload does not clear it (M1).
6. **DTOs carry references only — versioned** (data-model §4): `serializeUser` gains
   `photoUrl` (versioned, `?v=<photoVersion>`, C1) / `hasPhoto` / `photoVersion` /
   `photoRemovedNoticeAt`, all derived from the maintained flag + counter without selecting
   the bytes (C6); the Volunteers list extends its existing linked-account batch query; the
   admin users list gains the same fields per row (the C2 moderation surface);
   applicants/live lists share `attachApplicantPhotos` (one batch query per list).
   Registration approvals and print surfaces gain nothing; the full surface inventory with
   reasons is research §7.
7. **Initials identity is name-derived, by one shared function** (research §7): initials and
   colour come from the **normalised** full name under the written Arabic rules (titles
   dropped, «عبد» compounds as one unit, letter after «الـ», canonical input = the linked
   `User.fullName`) — guaranteeing the same person renders identically as a `Volunteer` row
   and as a `User` in the header (US3-2). Namesakes collide identically, by design (M14).
8. **Audit on the 002 pattern, with its wrapper** (research §10): `ProfilePhotoAuditRecord`
   (`set_photo` / `remove_photo` / `moderate_remove_photo` / `photo_read_bulk_alert`;
   success + failure results incl. `version_conflict` and `rate_limited`); the moderation
   route uses 002's route-layer `requireRole` wrapper so forbidden attempts are recorded
   (M12); moderation records carry the removed image's hash (M7) and an optional reason.
9. **Profile access extension is routing + composition only** (research §11): `/me/profile`
   moves to the all-roles group; the page renders photo + account («دورك: …», faculty for
   deans) + password sections for everyone and keeps interests/activities student-only; staff
   reach it via the header block (no new nav link — Decision 1 leaves no room and none is
   needed); the student dock is untouched; `GET/PATCH /api/auth/me` need no server change.

## Implementation Roadmap (for /speckit-tasks)

- **P-0 — Server foundation**: `User.photo` (`select: false`) + `hasPhoto` + `photoVersion` +
  `photoRemovedNoticeAt`; `image.service.ts` extraction (news refactor, behaviour-identical);
  `profilePhoto.service.ts` (avatar pipeline with the exact-512 canvas rule + first-frame
  extraction, own-photo set/remove, version-targeted moderation removal with notification +
  audit + compensation, identical-reupload hash check); `ProfilePhotoAuditRecord`;
  validators (upload cap 300,000); the 5 endpoints; the two per-user limiters (uploads
  10/hour, photo reads 600/hour) + the bulk-read anomaly counter; `serializeUser` extension;
  DTO photo fields for the users list / volunteers / applicants / live lists (server side).
  **Gate**: lint + strict typecheck + full server tests + full client tests pass
  (Principle V); news suites unchanged and green after the extraction.
- **P-1 — Client identity plumbing**: `photoBlobCache` extraction from `useNews.ts` (news
  behaviour identical); `usePhotoBlob`; `avatar.ts` + `Avatar.tsx`; client types; the Navbar
  rework (role span out, user block in per Decision 1, desktop + mobile); AR strings.
  **Gate**: Principle V + Navbar/dock regression tests green; header structure asserted in
  tests (no role label, user block present, name cap classes present).
- **P-2 — Profile page & crop flow**: `/me/profile` all-roles routing; role-aware profile page
  per the research §11 matrix («دورك» line + dean faculty in the account card, student
  sections preserved); `ProfilePhotoCard`; the §3 load path (HEIC + 15 MB pre-flights,
  orientation-normalised decode, working copy); `cropGeometry` (anchor zoom + per-image zoom
  cap) + `AvatarCropDialog` (dimensions contract, dirty-state dismissal rules, save-failure
  keeps the crop); remove flow behind the Q4-A confirmation; moderation banner + header dot
  + dismiss. **Gate**: Principle V + crop geometry unit tests (incl. anchor-drift and zoom-cap
  cases) + profile page role-matrix tests + dialog-at-360×640 assertions.
- **P-3 — List surfaces & moderation UI**: `VolunteersTable` + `VolunteerProfilePage` avatars
  and the admin moderation action (confirm dialog, sends `photoVersion`); **the admin
  user-management rows (all roles) gain avatar + the moderation action** (C2);
  `ApplicantsModal` + `LiveAttendeesTable` avatars; initials fallback everywhere a photo is
  absent (incl. the Avatar loading/failed states, research §7); payload-hygiene assertions
  (no `data:image` in any list response). **Gate**: Principle V + surface tests incl. Q3-B
  cross-faculty rendering (a dean sees an other-faculty applicant's real photo in an
  all-faculty opportunity's lists) + the Q2-B list surfaces at 360px with no horizontal
  scroll (M24).
- **P-4 — Final gate + live verification**: full Principle-V gate from a clean state; live
  Chrome walkthrough — header measurements at 1440/1280 with a long-named admin
  **and a forced classic scrollbar** (`scrollWidth == clientWidth`, one row; research §8) +
  1536/1920 spot checks + the decision-A behaviour at 1100/1024 (name absent, avatar present
  and linking to the profile, no worse than the pre-feature bar) + one manual Windows Chrome
  confirmation, 390/360 mobile bars,
  end-to-end crop upload with a real photo (incl. a 200×200 rejection, a 1000×400 pass, an
  EXIF-rotated photo landing upright, and a **manual real-device pinch check** on a physical
  Android phone, M17), moderation round-trip (admin removes a student's photo → student's
  bell + profile banner + header dot; admin removes a dean's photo **from the user-management
  surface** → dean's banner + dot; a stale-version removal → 409; re-uploading the identical
  removed image → rejected), remove-with-confirmation incl. the cancel path, staff profile
  access per the §11 matrix, initials consistency across header/list/profile. Screenshots
  filed with the phase report.
  **Gate**: all of the above pass; anything unverifiable is reported as unverified.

## Complexity Tracking

| Decision | Why | Simpler alternative rejected because |
|---|---|---|
| Extract `image.service.ts` / `photoBlobCache.ts` instead of duplicating the 002 pipeline | One security-sensitive decode path and one blob cache, shared by news + photos; drift between copies is the failure mode 002's Goldfish review flagged | Copy-paste is less code today and two divergent validators tomorrow; the extractions are behaviour-preserving and covered by the existing 002 suites |
| In-house crop component instead of `react-easy-crop` | Zero new dependencies (the feature adds none at all); full Arabic/RTL control; geometry isolated as a pure unit-tested module | The library saves ~a day of component work but adds a permanent dependency for one fixed-shape crop, and its output still needs the same canvas serialisation (research §3) |
| Three moderation-notice channels (Notification + profile banner + header-avatar dot) | The bell is student-only UI and the banner sits on a page staff may not open for months; dean/admin victims would otherwise never be informed, violating Q1-A (Goldfish M20) | Bell-only silently fails FR-018 for staff; banner-only would deny students the platform's standard notification surface and is too passive for staff; the dot costs one badge on a block the feature already renders on every page |

## Risks & Mitigations

| # | Risk | Mitigation |
|---|---|---|
| R1 | **Header overflow at 1280 with avatar + name (SC-005)** — the feature's binding constraint; the concept pass measured ~22px overflow against the pre-News 7-link bar | Solved arithmetically before implementation (research §8): the role span's removal frees 122px, the name is hard-capped per breakpoint (112/180/200px), the name shows only ≥1280, and every figure comes from live measurement of the real bar — **recomputed net of a 17px classic-scrollbar reserve (C7)**, with the 1280 margin tightened 24→12 to absorb it (residual +4.7 at every bound width) — then re-measured live as a P-4 gate with a long-named admin **and a forced classic scrollbar**, plus a manual Windows Chrome confirmation. If the live gate fails, the pre-agreed fallback is tightening the 1280 name cap (each 8px of cap = 8px of residual), never touching links or the brand zone |
| R2 | The `image.service.ts` / `photoBlobCache.ts` extractions regress feature 002 | Behaviour-preserving moves only; the 82 server + 38 client news tests are the regression net and run in every phase gate from P-0/P-1 onward |
| R3 | Hand-rolled crop interactions (pinch especially) feel poor on real phones | Geometry is isolated and unit-tested (incl. anchor-zoom drift); the stage sets `touch-action: none`; pinch is **required** and the P-4 gate includes a manual real-device pinch check on a physical Android phone — an emulated pass cannot judge it, and a failure is a blocker to fix, not a pre-approved cut (research §3, M17) |
| R4 | Photo route authorisation (any member → any user) is broader than faculty isolation elsewhere | It is the owner's explicit Q3-B decision, formalised as **Constitution Amendment A1 (v2.0.0)** and scoped to photo bytes only; list scoping is untouched. (The earlier "unguessable ObjectIds" mitigation was **false** — ids are timestamp-sequential and broadcast in every photoUrl — and is withdrawn, Goldfish C5.) The real mitigations: a per-user read rate limit (600/hour), the aggregate bulk-read anomaly audit (FR-019), `no-store` + `Vary: Authorization` on the route, and non-active targets unservable — documented in spec FR-015/FR-019 and contracts §4; revisit the breadth only on the owner's word |
| R5 | Payload bloat or bytes leaking into JSON as surfaces multiply | DTOs are reference-only by construction (data-model §4), `User.photo` is `select: false` with exactly two enumerated `+photo` select sites (C6), and P-3 adds test assertions scanning list/session responses for `data:image`; batch helpers keep query count constant per list |
| R6 | Staff profile extension breaks student profile/dock flows | The route group change is additive (student role remains allowed); student sections render under the same conditions as today; dock items are `navLinks`-driven and untouched; P-2 tests cover the role matrix incl. the student view |
| R7 | Transparent or EXIF-rotated phone photos render black or sideways | The client normalises EXIF orientation at decode (`createImageBitmap` `imageOrientation: 'from-image'`, research §3) and white-fills the crop canvas; the server flattens onto white and `rotate()`s as a second line of defence for direct API uploads (research §2, M4); P-4 live pass includes a transparent-PNG source and an EXIF-rotated phone photo that must land upright |
