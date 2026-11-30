# Research: Profile Photo (الصورة الشخصية)

**Feature**: `003-profile-photo` | **Date**: 2026-11-30
**Inputs**: `spec.md` (Clarify complete — Q1-A, Q2-B, Q3-B, Q4-A, Q5-B), the approved concept set
(`~/workspace/dorak-concepts/avatar/`), and a read of the current codebase after feature 002
shipped (header, auth, users, notifications, news image pipeline, volunteers / applications /
live-attendance services and their client surfaces). Header figures in §8 were **measured live**
against the running application (Playwright/Chromium, seeded admin session, real Cairo font),
not estimated.

---

## 1. Image pipeline: extract and reuse the News `sharp` pipeline

**Finding.** Feature 002 built exactly the discipline this feature needs, inside
`server/src/services/news.service.ts`:

- `processNewsPhoto(dataUrl)` — data-URL format gate (jpeg/png/webp only) → base64 decode →
  `sharp` metadata decode-verify (real format must match the declared one; dimension cap
  8192px; pixel cap 40MP; frame cap 100) → downscale inside 2048px → JPEG quality-82 re-encode
  (which strips EXIF/metadata) → stored data-URL length cap (`NEWS_PHOTO_MAX_LENGTH =
  1_400_000`). Every failure is a coded Arabic `AppError` 400.
- `getNewsPhotoImage(id, ifNoneMatch)` — decode to bytes, SHA-256 ETag, `304` on match, and the
  photo-route header discipline (`Cache-Control: private, max-age=0, must-revalidate`,
  `X-Content-Type-Options: nosniff`, restrictive CSP) defined in 002's contracts. (003's own
  photo route deliberately diverges from that discipline in two places — `no-store` instead
  of `max-age=0` and an added `Vary: Authorization` — because face photos are personal,
  moderation-removable data; contracts §4, Goldfish M8. News is untouched.)
- Client side, the authenticated blob/object-URL cache lives in `client/src/hooks/useNews.ts`
  (Map keyed by photoUrl → `{ etag, objectUrl }`, 50-entry LRU with revoke-on-evict,
  `If-None-Match` revalidation) behind the `useNewsPhotoBlob` hook.

**Decision.** Extract, do not duplicate:

- `server/src/services/image.service.ts` gains the shared core:
  `decodeAndVerifyImage(dataUrl, messages, options)` (format gate + decode-verify against the
  shared input limits) and `encodeJpeg(buffer, transform)`; `news.service.ts` is refactored to
  call it with the news constants, **behaviour-identical** (the 82 news server tests are the
  regression net). The accepted-format set is an explicit per-feature option of the core: news
  keeps `jpeg/png/webp` (and keeps rejecting GIF), while the avatar variant passes
  `jpeg/png/webp/gif` with first-frame extraction (Goldfish M10 — §2). The avatar variant
  lives in the new `server/src/services/profilePhoto.service.ts` and calls the same core with
  the avatar constants of §2.
- The client blob cache is extracted from `useNews.ts` into
  `client/src/utils/photoBlobCache.ts` (cache + `fetchPhotoObjectUrl(photoUrl)`) with a shared
  `usePhotoBlob(photoUrl)` hook; news imports are re-pointed with no behaviour change (the 38
  news client tests are the regression net). The `Avatar` component and the news photo
  components then share one cache, so a photo fetched for a list is reused in the header and
  vice versa.
- **Cache semantics (Goldfish C1/M23).** The cache is keyed by the **versioned** `photoUrl`
  (FR-012): a replaced photo arrives under a new key, so no invalidation protocol is needed —
  the old entry simply becomes unreachable and LRU-evicts. A cache **hit renders instantly**
  from the existing object URL and revalidates in the background (`If-None-Match`); rendering
  never blocks on the conditional request. The LRU capacity is raised from 50 to **150
  entries** for list scale (the Volunteers list is paginated at ≤100 rows/page; a live
  attendance screen plus header plus a list page stay resident together). Live-page refreshes
  do not remount `Avatar` components (keyed by user id + photo version), so a refresh issues
  no photo refetch storm — only genuinely new versions fetch.

**Rejected alternative.** Copying the pipeline into a photo service. Two drift-prone copies of
a security-sensitive decode path is exactly what 002's Goldfish review warned against.

## 2. Avatar stored form: fixed square, 256×256 JPEG

**Decision.**

- Stored form: `data:image/jpeg;base64,…` produced server-side by
  `metadata verify → first frame only (animated inputs) → rotate() (EXIF orientation) →
  resize(256, 256, { fit: 'cover', position: 'centre' }) → flatten({ background: '#ffffff' })
  → jpeg({ quality: 82 })`.
  The client already sends a centred square (§3), so the server cover-resize is a defence-in-
  depth normalisation, not the crop itself. `rotate()` is the **second** line of defence
  (Goldfish M4): in the real flow the client normalises EXIF orientation at decode (§3) and
  its canvas output carries no EXIF, so `rotate()` matters for direct API uploads.
- **Animated inputs (M10)**: the avatar pipeline accepts `gif` and animated `webp` and pins
  first-frame extraction (`sharp(buffer, { animated: false })` semantics — page 0 only), so
  the spec's "stored as its first frame" promise is implementable and true. News is unchanged
  (its format gate still rejects GIF; the accepted set is a per-feature core option, §1).
- 256×256 is sized from the largest render: the profile card shows the photo at 96px CSS
  (192px at 2× device pixel ratio); lists and the header render 32–36px. 256 covers every
  surface at 2× with headroom, and a 256×256 q82 JPEG is ~15–35 KB (≈45 KB as a data URL) —
  two orders of magnitude below the news cap. Stored-length ceiling:
  `PHOTO_STORED_MAX_LENGTH = 200_000` characters (a generous guard, ~6× the typical size).
  **Recorded trade-off (Goldfish m7)**: at 3× device pixel ratio the 96px profile card would
  ideally want 288 device px, so the stored 256 is upscaled by ≤1.125× on that one surface on
  3× phones — a mild, photo-content softness accepted deliberately to keep the stored size
  (and the §4 zoom-cap arithmetic, which is defined against 256) stable; lists/header at
  32–36 CSS px are oversupplied at any DPR.
- `flatten` onto white handles transparent PNG/WebP sources (an alpha channel must not turn
  black in JPEG); the client crop canvas is also white-filled before drawing, for the same
  reason.
- Constants: `PHOTO_TARGET_DIMENSION = 256`, `PHOTO_STORED_MAX_LENGTH = 200_000`,
  `PHOTO_UPLOAD_MAX_LENGTH = 300_000` (the request-schema cap, Goldfish M11 — contracts §1),
  `PHOTO_MIN_SOURCE_DIMENSION = 256` (§4, as remediated). Input safety limits (8192px / 40MP
  / 100 frames) are shared with news via the extracted core.

## 3. Crop UI: build in-house (React + canvas), no new dependency

**Options evaluated.**

| Option | Cost | Assessment |
|---|---|---|
| **In-house `AvatarCropDialog` + pure geometry module** | ~1 component + 1 pure module; zero dependencies | Full control of Arabic/RTL strings and the circular mask; reuses the existing `client/src/utils/imageFile.ts` patterns (`loadImage`, canvas serialisation, JPEG output); geometry is a pure function, unit-testable in the existing Vitest setup |
| `react-easy-crop` | +1 client dependency (~30 KB) | Mature pan/zoom/crop, but its output still needs the same canvas serialisation; RTL behaviour, touch handling and Cairo-styled chrome would still need verification and overrides; the project has added exactly one dependency across two features (server-side `sharp`, owner-approved in 002) — a client dependency for a single fixed-shape crop does not clear that bar |
| Native `<input type=file>` + no crop (centre-crop server-side) | smallest | Violates FR-003 / the owner's binding refinement (1): the user must choose what shows inside the circle |

**Decision: in-house.** Design:

- **Load path (Goldfish M4/M18/M19) — pre-flight before any decode, orientation normalised at
  decode:**
  1. **HEIC check first**: if the file's type is `image/heic`/`image/heif` or its name ends
     `.heic`/`.heif`, reject immediately with «صيغة HEIC غير مدعومة — حوّل الصورة إلى JPG
     وحاول مجدداً» (browsers in scope cannot decode HEIC into the crop canvas at all; this is
     a recorded platform limitation, spec edge case).
  2. **File-size pre-flight**: `file.size` > **15 MB** → reject with «حجم الملف كبير جداً —
     اختر صورة أصغر من 15 ميغابايت» — before a single byte is decoded, so a 50 MB camera
     original can never crash a low-RAM phone tab.
  3. **Decode with orientation**: `createImageBitmap(file, { imageOrientation: 'from-image' })`
     where supported (fallback: an `<img>` decode, which applies EXIF orientation per the
     platform default), so the bitmap the crop sees is already upright and its dimensions are
     the **post-orientation** natural dimensions. The Q5-B minimum check (§4) runs against
     these original dimensions.
  4. **Working copy**: if the longer side exceeds 2048px, the bitmap is drawn once onto a
     downscaled canvas and the crop operates on that copy. The downscale is **bounded on both
     sides** (Analyze M-A1): the scale factor is `min(1, 2048 / longerSide)` but never so
     small that the shorter side drops below 256 when the original passed §4 — i.e.
     `scale = min(1, max(2048 / longerSide, 256 / shorterSide))`. For aspect ratios up to
     8:1 the 2048px bound governs as before; for wider sources the shorter-side bound wins
     and the working copy's longer side may exceed 2048px (a 4000×300 source yields a
     3413×256 working copy, not 2048×154). Crop geometry is computed in working-copy pixels,
     and the §4 zoom cap is defined against the working copy's shorter side — which this
     bound guarantees is ≥ the stored 256 whenever the original passed §4. The full original
     is never held as a DOM image through the interaction.
- `client/src/utils/cropGeometry.ts` — pure, unit-tested math: given the image's natural size,
  the square viewport size, a zoom factor and a pan offset, compute (a) the clamped offset so
  the image always covers the circle, and (b) the source rectangle to draw. Zoom is
  **anchor-based** (Goldfish M17): `zoomAt(state, anchorPoint, factor)` keeps the source point
  under the gesture centroid (pinch midpoint / wheel cursor) fixed, so zooming never drifts
  the framed face off-centre; centre-anchored zoom is the special case where the anchor is the
  stage centre. No DOM access.
- `client/src/components/AvatarCropDialog.tsx` — circular mask (a square stage with a
  `rounded-full` ring overlay and dimmed corners), drag to pan (pointer events), zoom via a
  slider **and** mouse wheel **and** two-pointer pinch. The stage sets **`touch-action: none`**
  (M17: without it the browser steals the gesture for page scroll and pinch is fiction). On
  save it draws the computed source rect to a white-filled 512×512 canvas and serialises JPEG
  (quality 0.85) to a data URL — 512 (2× the stored size) gives the authoritative server
  downscale headroom while keeping the upload ≈40–80 KB, far under the server's body limit.
- **Dialog dimensions contract (Goldfish M15)** — measurable, tested in P-2: stage =
  `min(320px, 100vw − 64px)` square; dialog `max-h-[92dvh]` with a **sticky footer** (the
  «إلغاء» / «حفظ الصورة» row is always visible); at 360×640 the full column (stage 296 +
  slider row + hint + footer + padding) fits inside 92dvh with **no dialog scroll**; on short
  landscape viewports the dialog body may scroll internally but the footer stays pinned. A
  quickstart scenario opens the dialog at 360×640 and asserts «حفظ الصورة» is visible without
  scrolling.
- **Dismissal rules (Goldfish M16)**: with no image loaded or an untouched image, backdrop
  tap / Android back / «إلغاء» close immediately. Once the user has panned or zoomed (dirty
  state), backdrop tap and back navigation do **not** discard silently — they surface the
  discard confirmation («تجاهل التعديلات؟») first; «إلغاء» in the footer asks the same when
  dirty.
- **Save failure & reselection (Goldfish m11)**: if the `PUT` fails, the dialog **stays open
  with the crop intact** and shows the server's Arabic message inline; the save button is
  disabled while the request is pending (no double-submit). The file input's value is reset
  after every selection, so re-choosing the **same** file after a rejection or a cancel fires
  a fresh `change` event.
- The dialog opens only after the load path above (incl. the §4 minimum check) passes; an
  unreadable/corrupt file fails with the FR-003 Arabic message before the dialog opens.
- Pinch is **required**, not a pre-approved drop (M17): the earlier "drop pinch if the live
  pass dislikes it" fallback is withdrawn — an emulated-viewport pass cannot judge two-pointer
  gestures, so the P-4 gate includes a **manual real-device pinch check** on a physical
  Android phone; a failure there is a phase blocker to fix, not a silent feature cut.

## 4. Q5-B minimum source dimension — remediated rule (Goldfish M2/M3)

**Decision: `PHOTO_MIN_SOURCE_DIMENSION = 256`, on the shorter side** — a source image is
accepted iff `min(naturalWidth, naturalHeight) ≥ 256`, i.e. the largest inscribable square
crop is at least the stored avatar's size.

Why the original 512 rule was wrong (M3): it demanded **both** dimensions ≥ 512 although its
own rationale ("never upscale onto the stored 256×256") only requires a ≥256px inscribable
square — so it rejected a 1000×400 photo (400×400 usable crop, 1.56× the stored size),
640×480 older-phone photos, and typical WhatsApp-compressed portraits, while its "2× protects
maximum zoom" argument silently assumed a zoom cap no document specified.

The remediated rule, with the zoom cap made explicit:

- **Acceptance**: shorter side ≥ 256. Passes: 1000×400 ✓, 640×480 ✓, WhatsApp-compressed
  (typically ≥800px) ✓, every normal phone photo ✓. Fails: 200×200 ✗, tiny thumbnails and
  stickers ✗ — exactly Q5-B's intent.
- **Zoom cap (numeric)**: the crop zoom `z` is capped per-image at
  **`zMax = min(shorterSide / 256, 4)`** (computed by `cropGeometry` from the working copy's
  shorter side, §3). At zoom `z` the selected source region is `shorterSide / z` px wide, so
  at `zMax` the region is ≥256px and maps onto the stored 256×256 at an upscale factor of
  **≤ 1.0 — the stored avatar is never upscaled**, at any permitted zoom, by construction.
  (A 512px source gets `zMax = 2` — the old intuition, now a consequence instead of a
  premise; a 400px-short-side source gets `zMax = 1.5625`.) The guarantee holds for **every**
  §4-passing source because §3's working-copy downscale is bounded so the working copy's
  shorter side never drops below 256 (Analyze M-A1): the extreme case, a 4000×300 source,
  works on a 3413×256 copy, so `zMax = min(256/256, 4) = 1` and the tightest permitted crop
  region is exactly 256px — never below the cover minimum, never upscaled. (Without the §3
  bound, that source's copy would be 2048×154 and `zMax ≈ 0.60` would sit below the minimum
  cover zoom — the defect this correction removes.)
- **Enforcement — stated honestly (M2)**: the minimum is enforced **client-side only**, after
  decode and before the dialog opens (Arabic rejection «الصورة صغيرة جداً — اختر صورة أكبر»,
  FR-003). The server **cannot** re-check it: the only image it ever receives is the client's
  fixed 512×512 canvas, which is 512×512 whether the true source was 5000px or an upscaled
  200px. What the server enforces instead (contracts §1): the received image is exactly
  512×512, the format/caps discipline, and the stored form. A user who bypasses the client
  and uploads an upscaled canvas directly harms only their own photo's sharpness — a quality
  rule, not an integrity one — and the documents now say so instead of claiming a server
  authority that cannot exist.

## 5. "User is informed" of a moderation removal (Q1-A / FR-018): two channels

**Finding.** The Notification system (`server/src/models/Notification.ts`,
`server/src/services/notification.service.ts`) is DB-persisted with a closed `type` enum —
today only `'absence_warning'` — and its only client surface is the student header bell
(`NotificationsBell` renders for students only; staff have no bell). A dean or admin whose
photo an admin removes would therefore never see a Notification.

**Decision — two channels, each reaching every role:**

1. **Notification record**: the `type` enum gains `'profile_photo_removed'`; a new
   `notifyProfilePhotoRemoved(recipientUserId)` helper in `notification.service.ts` creates the
   record (title/body in Arabic, `link: '/me/profile'`, `opportunity: null`). Students see it
   in the bell like any other notification.
2. **Profile-page notice (the literal Q1-A «تنبيه في صفحته الشخصية»)**: `User` gains
   `photoRemovedNoticeAt: Date | null`. A moderation removal sets it; the profile page shows a
   dismissible banner while it is set, and `POST /api/auth/me/photo-removal-notice/dismiss`
   clears it explicitly. This channel reaches dean/admin victims who have no bell, and it is
   carried on `PublicUser` (§6) so the client needs no extra fetch.
3. **Header pending indicator (Goldfish M20)**: a passive banner on a page staff may not open
   for months is not delivery. While `photoRemovedNoticeAt` is set, the header user block —
   which renders on **every** page from the session payload — shows a small gold dot badge on
   the avatar. A staff victim therefore encounters the notice in normal use, not by luck.

**Read-state semantics (M1/M20), one authoritative rule**: `photoRemovedNoticeAt` is the
authoritative pending flag; the banner and the header dot are both driven by it and disappear
together when it clears. It clears **only** via the dismiss endpoint — in particular a later
upload does **not** clear it (the original design let an upload silently erase a removal
notice the victim had never seen, voiding FR-018 for exactly the staff who have no bell). The
student's bell Notification is a courtesy copy with its own independent read state; dismissing
the banner does not mark the bell record read, and reading the bell record does not clear the
flag — the flag is the source of truth for "the user has acknowledged the removal". A repeated
moderation removal overwrites the timestamp: there is at most one pending notice, and its
banner text carries no count.

Extending the bell to staff is **out of scope** (it would change the staff header, which §8
shows has no spare width, and FR-018 does not ask for it).

## 6. Session payload: extend `serializeUser`, never bytes

**Finding.** `serializeUser` (`server/src/services/auth.service.ts`) produces `PublicUser`,
which is what login, `GET /api/auth/me` and `PATCH /api/auth/me` return, and what
`AuthContext` holds — the header renders from it. The upload endpoints returning the updated
`{ user: PublicUser }` (exactly like `PATCH /me` does today) makes the header update instantly
with no extra round trip.

**Decision.** `PublicUser` gains four fields, all references/metadata — never image bytes
(FR-012). Presence and version come from the maintained `hasPhoto` flag and `photoVersion`
counter on the record (data-model §1), so `serializeUser` never selects the `select: false`
photo bytes (Goldfish C6):

- `photoUrl: string | null` — the **versioned** `/api/users/<id>/photo?v=<photoVersion>`
  when a photo is stored, else `null` (C1);
- `hasPhoto: boolean`;
- `photoVersion: number`;
- `photoRemovedNoticeAt: string | null` (ISO), for the §5 banner + header dot.

## 7. List DTOs: batch photo resolution, one query per list

**Findings (current code).**

- **Volunteers list** — `listVolunteers` (`server/src/services/volunteer.service.ts`) already
  resolves each row's linked student account in ONE batched query
  (`fetchLinkedStudentUserIds`: `User.find({ volunteer: { $in: ids }, role: 'student' })`) and
  puts `linkedUserId` on every row. Extending that query's projection to also read photo
  presence yields `photoUrl` / `hasPhoto` per row with **zero additional queries**.
- **Opportunity applicants** — `listOpportunityApplicants`
  (`server/src/services/opportunity.service.ts`) returns applications carrying the applicant's
  `user` ObjectId plus a populated `volunteer`. **Live attendees** —
  `getLiveOpportunity` (`server/src/services/checkin.service.ts`) builds `LiveAttendee[]` from
  the same application shape. One shared helper,
  `attachApplicantPhotos(applications)` in `profilePhoto.service.ts`, batches one
  `User.find({ _id: { $in: userIds } })` query **projecting the `hasPhoto` flag +
  `photoVersion` only — never the bytes** (data-model §4.3; the bytes are loaded at exactly
  the two enumerated `+photo` select sites of data-model §1, and this helper is not one of
  them) and stamps `userPhotoUrl` / `userHasPhoto` / `userPhotoVersion` on each DTO; both
  services call it.
- **Registration approvals** (`/approvals`) list **pending** accounts — and pending accounts
  cannot hold photos (the global auth middleware rejects non-active writes with 403, so a
  pending user can never have uploaded one; US1 scenario 7). Every row would permanently show
  initials: adding avatar plumbing there is dead surface. **Excluded**, explicitly, from the
  Q2-B «قوائم الطلبات» scope — the applications lists that carry people who can hold photos
  are the opportunity applicants and live-attendance lists above. The student's own
  «طلباتي» page lists opportunities, not people — also excluded.
- **Printed reports/certificates**: not in Q2-B; excluded per the spec's assumptions.

**Surface inventory (Goldfish M13 — verified against the code, exhaustive for person rows):**

| Surface | Person rows? | Verdict |
|---|---|---|
| Header user block | own user | **Included** (§6/§8) |
| Profile page (own) | own user | **Included** (§11) |
| Volunteers list + volunteer profile | volunteers (linked users) | **Included** (batch query above) |
| Opportunity applicants (`ApplicantsModal`) | applicants | **Included** (`attachApplicantPhotos`) |
| Live attendees (`LiveAttendeesTable`) | accepted applicants | **Included** (`attachApplicantPhotos`); every attendee is an application in the current system — a row without a user account renders name-initials only (data-model §4.3) |
| Admin user management (`GET /api/users` rows, Deans page) | users of all roles | **Included as the moderation surface** (C2): row avatar + «إزالة الصورة»; this is where dean/admin photos are reachable |
| Dashboard action items (`ActionItemsBlocks`) | **No** — rows are opportunities with counts (`PendingUrgentItem.pendingCount`), linking into the applicants view | **Excluded**: no person identity renders there; the people appear in the linked `ApplicantsModal`, which is covered |
| Registration approvals (`/approvals`) | pending accounts | **Excluded** (reason above: pending accounts can never hold photos) |
| Student «طلباتي» (`MyApplicationsPage`) | opportunities, not people | **Excluded** |
| Deans list as a *recognition* surface | — | The deans are reached via the user-management rows above (C2); no separate display treatment |
| Printed reports / certificates | — | **Excluded** (Q2-B does not include print) |

**Initials/colour derivation (shared).** One client util (`client/src/utils/avatar.ts`) +
one component (`client/src/components/Avatar.tsx`) serve the header, the profile pages and
every list. The derivation (Goldfish M14 — fully specified, unit-tested):

- **Canonical input**: the linked `User.fullName` wherever a user account is linked (it is
  the string the header renders); for an unlinked row, the row's own displayed name. The
  `User` and `Volunteer` records carry independent `fullName` fields that nothing syncs — so
  the rule is: **the User record wins** for identity rendering whenever it exists.
- **Normalisation** (applied before both initials and colour hashing): trim; collapse every
  whitespace run (incl. NBSP) to a single space; remove tatweel (ـ) and Arabic diacritics
  (ً–ٟ); unify `أ إ آ` → `ا` for the **hash input** (initials display the letter as written).
- **Tokenisation**: split the normalised name on spaces and hyphens. Drop leading title
  tokens (`د.`, `دكتور`, `أ.`, `أستاذ`, `م.`, `مهندس`) repeatedly.
- **Units**: a token `عبد` merges with the following token into one compound unit
  («عبد الرحمن», «عبد الله» are one unit). Initials = the first letter of unit 1 + the first
  letter of unit 2; a single-unit name yields that unit's first **two** letters. For a token
  beginning with `الـ` (length > 2), the contributed letter is the first letter **after**
  «الـ» («الشاذلي» → ش; «العربي» → ع); a standalone «ال» token is skipped.
- Colour: a deterministic hash of the **normalised full name** (not a record id) selects from
  a fixed palette of six deep, white-text-safe tones aligned with the navy/gold identity.
  Hashing the name is deliberate: the same person appears as a `Volunteer` in one surface and
  as a `User` in another, with different record ids — US3 scenario 2 requires the same
  initials **and** colour in the list and in that person's header, which only a name-derived
  colour guarantees.
- **Namesakes**: two people with the identical normalised name get identical initials **and**
  colour — accepted and recorded (FR-010): the avatar is a rendering of the name, not a
  unique identifier; rows remain distinguishable by the full name text and their other
  columns.

**Avatar render states (Goldfish M22).** The `Avatar` component has exactly three states for
a photo user, all at a fixed size (no layout shift): **loading** → the initials rendering
(same initials, same colour — so the in-place swap when the photo lands is initials → photo,
never an empty or broken circle); **loaded** → the photo; **failed** (404 because the photo
was removed between list load and fetch, token expiry, network drop, undecodable blob) → the
initials rendering for the life of that mount, with a fresh attempt on remount. There is no
`<img>` element and therefore no broken-image state anywhere — SC-002's "0 broken images" is
true by construction, and quickstart S9 exercises the offline/failure path explicitly.

## 8. Header pixel budget — measured live (the SC-005 constraint)

**Method.** Playwright/Chromium against the running app (seeded admin session, real Cairo
font), viewports 1440×900 and 1280×800, plus canvas `measureText` for candidate names at the
header's sizes/weights. `document.scrollWidth == innerWidth` at both widths today.

**Scrollbar reserve (Goldfish C7).** The measurements above come from Chromium with overlay
scrollbars, which consume no layout width. On Windows with a classic always-on scrollbar
(~17px), the layout viewport is ~17px narrower — and the original +9.7px residual at 1280px
was smaller than that, so the bar would have overflowed for exactly the desktop users SC-005
binds, undetectably by a gate running in the same overlay environment. **Every budget below
is therefore computed against usable width − 17px**, and the P-4 gate is required to run with
a **forced classic scrollbar**: Chromium launched on a long page with an injected
`::-webkit-scrollbar { width: 17px }` + `overflow-y: scroll` stylesheet (layout viewport =
`innerWidth − 17`), asserting `scrollWidth == clientWidth` — plus one manual Windows Chrome
pass recorded in the phase report as confirmation.

**Measured current admin bar** (identical layout at both widths; the extra 160px at 1440 is
absorbed by the content's end padding):

| Element | 1280px | 1440px |
|---|---:|---:|
| Brand zone (146.27) + gold rule (3) | 149.27 | 149.27 |
| Content horizontal padding (both sides) | 52 | 132 |
| **Usable inner width** | **1078.73** | **1158.73** |
| 8 nav links (text 573 + 7 gaps × 20) | 713 | 713 |
| Role span today (98) + margin (24) | 122 | 122 |
| Divider (1) + margin (24) | 25 | 25 |
| Logout button (135) + margin (20) | 155 | 155 |
| **Nav total today** | **1015** | **1015** |
| **Slack today** | **63.7** | **143.7** |

Canvas-measured name widths at 14px / weight 700 (the header name style): typical name
«أحمد محمد السيد» = **107px**; long name «عبد الرحمن محمد عبد الله الشاذلي» = 204px; very long
«محمد عبد الرحمن إبراهيم حسن الشاذلي» = 237px — uncapped names cannot fit; a capped,
ellipsised name can.

**Design (the user block replaces the role span in the same slot).**

- Block: margin (`ms-3` at 1280–1439, `ms-6` at ≥1440 — tightened from the role span's
  margins at the binding width, see below) + avatar **32×32** + gap 8 + name at `text-sm`
  font-bold, `truncate`, with a hard `max-w` cap per breakpoint. Budgets are **net of the
  17px classic-scrollbar reserve** (C7):

| Breakpoint | Name cap | Block total | Budget (freed role span 122 + slack − 17 reserve) | Residual |
|---|---:|---:|---:|---:|
| 1280–1439 (`xl`) | 112px | 12+32+8+112 = **164** | 122 + 63.7 − 17 = 168.7 | **+4.7** ✓ |
| 1440–1535 | 180px | 24+32+8+180 = **244** | 122 + 143.7 − 17 = 248.7 | **+4.7** ✓ |
| ≥1536 (`2xl`) | 200px | 24+32+8+200 = **264** | 122 + 163.7 − 17 = 268.7 | **+4.7** ✓ |

  At 1280 the reserve is absorbed by tightening the block's start margin 24 → 12 (the block
  is a single link; a 12px separation from the link group remains visually distinct, and the
  divider + logout group downstream is untouched) — the name cap stays 112, so a typical name
  (107px) still fits **in full** at 1280; only genuinely long names ellipsise — exactly US2
  scenario 4. The dean bar (7 links) and student bar (6 links + 40px bell) are strictly
  looser by the same arithmetic.
- **The ≥1536 row is derived, not extrapolated (Goldfish M5).** The content's end padding is
  `lg:pe-[max(2rem,calc((100vw-80rem)/2+2rem))]` (Navbar.tsx): above 1280 it grows 0.5px per
  viewport px with **no max-width cap**, while the 2xl link gaps (24px) and the 200px name
  cap are fixed — so usable width grows and nothing else does. At 1536: padding-end =
  (1536−1280)/2+32 = 160 → usable = 1536 − 149.27 − 180 = 1206.73; nav = links 741 (2xl gaps)
  + block 264 + divider 25 + logout 155 = 1185 → residual +21.7 before the reserve, +4.7
  after it — the same figure as the table, now with its derivation. At 1920 the residual only
  widens (+213.7 before reserve). The P-4 gate still spot-measures 1536×864 and 1920×1080 as
  confirmation.
- **Truncated-name fallback (Goldfish m9)**: the user-block link carries `title` = the full
  name and `aria-label` = «الملف الشخصي — <full name>», so a truncated name is always
  recoverable by hover/screen reader. In RTL, `truncate` consumes the **end** of the name
  (the family-name side); the P-4 pass visually confirms the ellipsis lands there, including
  for a mixed Arabic/Latin name.
- **Breakpoint behaviour**: the name renders only at **≥1280px** (`hidden xl:block` on the name
  span). At 1024–1279 the desktop bar shows the avatar-only block: that range is already tight
  today (the current 8-link bar with the role span fits only from ≈1140px up), and swapping the
  114px role slot (at `lg` margins) for a 48px avatar block *reduces* the strain instead of
  adding to it. Below `lg`, the mobile bar (§9) is likewise avatar-only. The owner's
  requirement — avatar + name **replace** the role label — holds at both SC-005 binding widths
  and everywhere the name shows; the role label leaves the header at **all** widths.
- **Owner decision A (2026-11-30) — this breakpoint is the settled design, and C8/m12 are
  closed by it.** The spec's Recorded Constraint originally forbade dropping the name at any
  width; the Goldfish remediation (C8) stopped on the contradiction because the arithmetic
  above proves compliance impossible at 1024–1279: usable width at 1024, net of the brand zone,
  padding, and the 17px scrollbar reserve, is already exceeded by the links + divider + logout
  alone — even the avatar-only block (48px) overflows there, and the pre-feature bar itself
  fits only from ≈1140px up. The owner therefore amended the constraint (spec.md, Recorded
  Constraint): name ≥1280, avatar-only 1024–1279 and on mobile. Minor **m12** — the
  1024–1139px range "admitted broken and assigned to no one" — is resolved by the same act:
  FR-009 is scoped honestly to ≥1280px, the sub-≈1140px tightness is recorded as a
  pre-existing condition outside this feature's scope, and quickstart S3 step 5 owns the
  "no worse than before" verification for that range.
- The dean's faculty, today appended to the header role span, leaves the header with it; it is
  shown on the profile page next to the «دورك» line (§10 of the plan) — the spec's recorded
  assumption, resolved here deliberately.

**Conclusion: FITS WITH BREAKPOINT** — no link, the logout label, or the brand zone changes;
the fit is arithmetic, hard-capped, and re-verified live in the P-4 gate.

## 9. Mobile bar budget — measured

At 360px (FR-017's binding width), measured: brand zone 109.31 + rule 3 + content padding 32 →
usable 215.69px. Student bar today: bell 40 + labelled logout 120 = 160 → **55.69px free**;
the avatar-only user block costs 40 (avatar 32 + `ms-2` 8) → residual **+15.69** ✓. Admin bar
(no bell): 95.69 free ✓. At 390px everything gains 30px. The block sits after the bell
(students) / at the content start (staff), logout keeps its `ms-auto` end position, and the
tappable avatar navigates to the profile (FR-008).

## 10. Audit: a parallel record, not the news collection

`NewsAuditRecord` + `writeNewsAuditRecord` (002) are shaped around news items (`itemId` refs a
NewsItem), so photos get their own collection on the identical pattern:
`ProfilePhotoAuditRecord` — actor `{ userId, role }`, `action ∈ set_photo | remove_photo |
moderate_remove_photo | photo_read_bulk_alert`, `targetUserId`, `result ∈ success |
validation_error | forbidden | not_found | version_conflict | rate_limited`, optional
`removedPhotoHash` + `reason` on moderation records, timestamp; failed attempts written at
the route layer, exactly as news does. No photo bytes or names in the record — ids, enums,
and the removed image's hash only.

**Interception points (Goldfish M12).** Role-forbidden moderation attempts are rejected by
middleware-class code **before** any handler — so the moderation route copies 002's proven
mechanism explicitly: a route-layer `requireRole('admin')` **wrapper** (as in
`server/src/routes/news.routes.ts`) that writes the `forbidden` audit record itself before
returning the 403. Attempts rejected by the **global status gate** (non-active accounts)
remain unobservable to any route layer — recorded as the FR-019 limitation, not papered over:
the plan's audit promise is "every attempt that reaches routing", and the documents say so.

**Atomicity (Goldfish M1).** The codebase contains zero transaction usage and the deployment
topology does not guarantee a replica set, so moderation's all-or-nothing effect is built
from what MongoDB does guarantee: the photo fields live on **one** document and are written
by a single conditional atomic update (`findOneAndUpdate` filtered on the expected
`photoVersion` — which also makes the version-targeting race-free: a concurrent upload bumps
the version and the conditional update simply matches nothing). The Notification and audit
writes follow; on their failure the handler compensates by restoring the prior photo fields
and fails the request (data-model §6, invariant 3). Own-photo set/remove are single-document
writes and need no compensation.

**Read discipline (Goldfish C5).** Photo reads are not audit-recorded per request (a
per-read audit row for every avatar in every list would drown the trail). Instead: the bytes
route carries a per-user rate limit (600/hour, contracts §4), and a per-user daily counter of
**distinct** photo targets read; crossing **200 distinct photos in a day** writes one
`photo_read_bulk_alert` audit record (at most one per user per day) plus a structured server
log line carrying the exact count. Bulk harvesting is thus both throttled and visible in
aggregate — which is what the design claims, no more.

## 11. Profile access for staff (FR-005)

`/me/profile` currently sits in the student-only `ProtectedRoute` group in `client/src/App.tsx`
and renders `StudentProfilePage`. The route moves to the all-roles group
(`allowedRoles={['admin','dean','student']}`); the page becomes role-aware per the matrix
below. Staff reach it via the header user block — **no new nav link** (§8 leaves no room, and
none is needed). The student dock's «حسابي» item is untouched (it is a `navLinks` student item
pointing at the same route). The server needs no change: `GET/PATCH /api/auth/me` are already
role-agnostic, and the global middleware's status gate already enforces active-only writes.

**Per-role content matrix (Goldfish M21 — the staff page is specified positively, not by
exclusion):**

| Section | Student | Dean | Admin |
|---|---|---|---|
| «الصورة الشخصية» card (avatar, camera badge, change/remove, moderation banner) | ✓ | ✓ | ✓ |
| Account card: name, email | ✓ | ✓ | ✓ |
| «دورك: …» line (FR-006) | «متطوع» | «عميد / منسق كلية» | «مسؤول النظام» |
| Faculty line (inside the account card, beside «دورك» — its ONE placement) | own faculty | own faculty | — (no faculty) |
| Academic identifiers (university id / level, as today) | ✓ | — | — |
| Interests section | ✓ | — | — |
| Activities / hours / certificate-progress sections | ✓ | — | — |
| Password change | ✓ | ✓ | ✓ |

The dean's faculty appears exactly once in the whole design: the account-card line above
(the header copy leaves with the role label, §8). Quickstart S8 verifies the matrix cell by
cell, so an unlisted student-shaped block rendering for staff fails the gate instead of
passing by omission.
