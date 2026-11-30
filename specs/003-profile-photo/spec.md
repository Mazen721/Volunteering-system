# Feature Specification: Profile Photos («الصورة الشخصية») — User Avatars for Dorak

**Feature Branch**: `003-profile-photo`

**Created**: 2026-11-30

**Status**: Clarified (Clarify session 2026-11-30 complete — see §Clarifications); Goldfish remediation applied 2026-11-30 on the owner's approval (all criticals + majors from `~/workspace/dorak-concepts/avatar/goldfish-003.md` resolved in this package; FR-014/FR-015/FR-018 amended, FR-019 added, and Constitution Amendment A1 v2.0.0 recorded for Q3-B); Goldfish critical **C8 closed 2026-11-30 by owner decision A** — the header name renders at ≥1280px only and the user block is avatar-only below that (see the Recorded Constraint, as amended)

**Input**: User description: "Give every user of the Dorak volunteering platform (student, dean, admin) one personal profile photo («الصورة الشخصية»). The user uploads the photo from their profile page («ملفي الشخصي»), where a large round avatar with a camera badge offers «تغيير الصورة» and «إزالة الصورة». Uploading passes through an Instagram/Facebook-style circular crop: the user pans and zooms the chosen image inside a circular frame, and only what is inside the circle is saved. There is exactly one photo per user — no gallery — and a new upload replaces the old one. The header user block shows the avatar together with the user's NAME (replacing the role label the header shows today), and clicking the header user block opens the profile page. The role text moves into the profile page as a «دورك: …» line. A user with no photo is represented by their initials inside a coloured circle. Avatars also appear beside names in staff lists, concept-proven on the Volunteers list. Only the owner may change or remove their own photo. The approved concept design (real-site simulation screenshots: header close-up, profile page on desktop and at 390px mobile, and the admin Volunteers list, in `~/workspace/dorak-concepts/avatar/`) is the visual reference for this feature; the owner's binding refinements recorded above govern wherever a concept screenshot predates them (the concept header still shows the old role label — the name-replaces-role refinement supersedes it)."

## Recorded Constraint: Header Space (read before planning)

The header is the tightest surface in the platform, and this feature deliberately adds to it. With the News feature (002) shipped, the admin top navigation carries **8 links**; the concept round measured that an avatar plus an always-visible user name overflows the bar at 1440px by roughly 22px — and that measurement was taken when the admin nav had only 7 links. The requirement stands as decided by the owner: **the header shows the avatar and the user's name, and the role label leaves the header** (FR-007). How the bar absorbs this responsively (name truncation, breakpoint behaviour, spacing) is a Plan-phase decision, but the Plan must solve it inside this constraint — it may not restore the role label, or let the navigation wrap or overflow at the SC-005 binding widths (1440px and 1280px). The dean's faculty indicator currently shown beside the role label in the header is likewise a header detail the Plan must place deliberately (the profile page's «دورك: …» line is its natural home).

**Amendment — owner decision A (2026-11-30), closing Goldfish critical C8.** The original wording of this constraint ("the Plan … may not drop the name") is **superseded** by the owner's decision, taken after the Goldfish remediation measured the bar: **the user's name renders in the header at viewport widths ≥1280px only; at 1024–1279px the header user block is avatar-only, and the mobile bar (<1024px) is avatar-only as before.** This is an owner amendment of the constraint, not a violation of it. The reason is measured impossibility, not preference: the remediation arithmetic (research §8) shows the current 8-link bar itself fits only from ≈1140px up at `lg`, and even an avatar-only user block overflows at 1024px once the 17px classic-scrollbar reserve (Goldfish C7) is applied — no arrangement of the permitted elements (nav links, brand zone, and logout label all untouchable) closes 1024–1279 with a name present. The name requirement therefore binds exactly where SC-005 binds (1440px and 1280px), the avatar — the block's identity anchor and its link to the profile page — is present at **every** width, and the role label still leaves the header at all widths. Minor m12 is resolved by the same decision: FR-009 is scoped honestly to ≥1280px for the name, and the pre-existing tightness of the bar below ≈1140px is recorded as a pre-existing condition outside this feature's scope (quickstart S3 verifies the feature makes that range no worse).

## Clarifications

### Session 2026-11-30

- Q: لو مستخدم رفع صورة شخصية غير لائقة، هل الأدمن يقدر يشيل صورة مستخدم تاني (ترجع للأحرف الافتراضية) ولا التحكم في الصورة لصاحبها بس؟ → A: أيوه — الأدمن يقدر يشيل صورة أي مستخدم وترجع للأحرف الافتراضية، والمستخدم يعرف إن صورته اتشالت (تنبيه في صفحته الشخصية)، والعملية تتسجل (FR-018).
- Q: غير الهيدر والصفحة الشخصية وقايمة المتطوعين (اللي في الكونسبت)، الصور الشخصية تظهر في قوائم وأسطح تانية ولا نقف عند كده؟ → A: قايمة المتطوعين + قوائم الطلبات والمشاركين في الفرص (شاشات الحضور المباشر) (FR-014). *(قرار صاحب المشروع أوسع من التوصية — التوصية كانت A «قايمة المتطوعين بس» — واتسجل القرار زي ما هو من غير إعادة نظر.)*
- Q: الدين مقيد بكليته في كل القوائم — صور المستخدمين اللي بيشوفها في قوائمه تبقى محكومة بنفس تقييد الكلية ولا الصورة هوية عامة على المنصة كلها؟ → A: الصورة هوية عامة: الدين بيشوف صورة أي مستخدم في أي سطح مشترك حتى لو المستخدم بره كليته (FR-015). *(قرار صاحب المشروع أوسع من التوصية — التوصية كانت A «نفس تقييد الكلية» — واتسجل القرار زي ما هو من غير إعادة نظر. القرار ده بيغير إخفاء الصور بس، مش عضوية القوائم: مين بيظهر أصلاً في قوائم الدين فضل محكوم بتقييد الكلية زي ما هو.)*
- Q: لما المستخدم يدوس «إزالة الصورة» في صفحته الشخصية، الإزالة تتم فوراً ولا يظهر تأكيد الأول؟ → A: يظهر حوار تأكيد قبل الإزالة (زي حوارات تأكيد الحذف الحالية في المنصة) (US4).
- Q: شاشة القص تستقبل أي صورة مهما كانت صغيرة الأبعاد، ولا ترفض الصور اللي أبعادها أقل من حد أدنى؟ → A: ترفض الصور اللي أبعادها أقل من حد أدنى (يحدده التخطيط) برسالة عربية واضحة (FR-003).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Upload and Crop a Profile Photo (Priority: P1)

Any user (student, dean, or admin) opens their profile page («ملفي الشخصي») and finds a «الصورة الشخصية» card holding a large round avatar with a camera badge. They press «تغيير الصورة», choose an image, and land in a circular-crop step where they pan and zoom the image inside a circular frame until the right part of the photo is inside the circle; confirming saves exactly that circular view as their one profile photo. The new photo then appears on their profile page, in the header beside their name, and in the staff lists that show avatars.

**Why this priority**: The photo is the feature's core object; without an upload-and-crop flow that guarantees the saved image is the part of the picture the user actually chose, every other surface (header, lists) has nothing correct to show.

**Independent Test**: Log in as a student, open «ملفي الشخصي», upload a wide photo, drag/zoom it in the circular crop so a specific face is centred, confirm, and verify the saved avatar shows that face — on the profile page and in the header — and that uploading a second photo replaces the first everywhere (only one photo ever exists).

**Acceptance Scenarios**:

1. **Given** an authenticated `active` user of any role, **When** they open their profile page, **Then** a «الصورة الشخصية» card shows their current avatar (their photo, or the initials default when they have none) with a camera badge and «تغيير الصورة» and «إزالة الصورة» actions.
2. **Given** a user who chooses an image file, **When** the file is accepted, **Then** a crop step opens showing the image inside a circular frame, and the user can pan and zoom it before confirming.
3. **Given** a user who confirms the crop, **When** the save completes, **Then** the saved photo is exactly the framed circular view, and it appears on the profile page and in the header (beside the user's name at ≥1280px, per FR-007) without requiring re-login.
4. **Given** a user in the crop step, **When** they cancel, **Then** nothing is saved and their previous photo (or no-photo state) is unchanged.
5. **Given** a user who already has a photo, **When** they upload and confirm a new one, **Then** the new photo replaces the old one on every surface and the old photo is no longer served anywhere — there is never more than one photo per user.
6. **Given** a user who chooses a file that is not a decodable image, **When** they attempt the upload, **Then** the upload is rejected with a clear Arabic message and their existing photo (or no-photo state) is unchanged.
7. **Given** an unauthenticated visitor or a user whose account is `pending`, `rejected`, or `disabled`, **When** they attempt to reach the profile page or any photo action, **Then** access is denied exactly as for every other protected area of the platform.
8. **Given** a user who chooses an image whose shorter side is below the minimum size (Clarify Q5-B; the threshold and rule are defined in FR-003), **When** the file is checked, **Then** the crop step does not open, the image is rejected with a clear Arabic message, and their existing photo (or no-photo state) is unchanged.

---

### User Story 2 - Header Identity: My Photo and My Name (Priority: P1)

Wherever a user is in the platform, the header's user block shows who they are: their avatar (photo or initials) beside their own full name — not the generic role label the header shows today. Clicking that block takes them straight to their profile page, where the photo can be changed.

**Why this priority**: The header is on every screen; making it personal (face + name instead of a role word) is the most visible part of the feature and the owner's explicit refinement, and the click target turns the header into the front door of the profile.

**Independent Test**: Log in as each role, verify the header shows that user's avatar and full name with no role label anywhere in the header, then click the user block and verify the profile page opens.

**Acceptance Scenarios**:

1. **Given** an authenticated `active` user with a photo, **When** any platform page renders, **Then** the header user block shows their photo avatar — and, at viewport widths ≥1280px, their full name beside it (at 1024–1279px and on mobile the block is avatar-only, per owner decision A in the Recorded Constraint) — and no role label is shown in the header.
2. **Given** an authenticated `active` user with no photo, **When** any platform page renders, **Then** the header user block shows their initials avatar — and, at viewport widths ≥1280px, their full name beside it (avatar-only below 1280px, per owner decision A).
3. **Given** a user on desktop or mobile, **When** they click or tap the header user block (avatar or name), **Then** they are navigated to the profile page («ملفي الشخصي»).
4. **Given** a user with a very long full name, **When** the header renders at desktop width, **Then** the name truncates gracefully (ellipsis) and the navigation remains on one row with no horizontal overflow (see the Recorded Constraint and SC-005).
5. **Given** a user who has just saved or removed a photo, **When** they navigate to any other page, **Then** the header reflects the new state (new photo, or initials after removal) without re-login.

---

### User Story 3 - Recognising People in Staff Lists (Priority: P2)

Staff (admin, and deans within their faculty scope) working in the Volunteers list see each volunteer's avatar beside their name — the person's photo when they have one, their initials in a coloured circle when they don't — so people are recognisable at a glance while reviewing hours, eligibility, and certificates.

**Why this priority**: The Volunteers list is where staff spend their review time and where putting a face to a name has operational value; it is the list surface proven in the approved concepts, and Clarify Q2-B extends the same treatment to the applications lists and the opportunity attendee / live-attendance lists, where recognising a person on sight matters just as much.

**Independent Test**: Log in as an admin, open «المتطوعون», and verify every row shows an avatar beside the volunteer's name — a photo for a volunteer who uploaded one, and the correct initials in a coloured circle for one who did not.

**Acceptance Scenarios**:

1. **Given** an admin on the Volunteers list, **When** the list renders, **Then** every row shows an avatar beside the volunteer's name: their photo if they have one, otherwise their initials in a coloured circle.
2. **Given** the same volunteer appearing in the list and in the header (when logged in as them), **When** both render, **Then** the avatar is identical — same photo, or same initials and same circle colour.
3. **Given** a dean on the Volunteers list, **When** the list renders, **Then** it contains only his own faculty's volunteers, exactly as today — this feature changes no list membership or scoping; and per Clarify Q3-B, in any shared surface where a user from another faculty legitimately appears to him, that user's real photo is shown — photos are a platform-wide identity and are never masked by faculty.
4. **Given** a volunteer who uploads, replaces, or removes a photo, **When** staff next load the list, **Then** the row shows the new state — photo bytes are never frozen into list payloads.
5. **Given** staff working in the applications lists or in an opportunity's attendee / live-attendance list (Clarify Q2-B), **When** the list renders, **Then** every row shows the person's avatar beside their name — their photo if they have one, otherwise their initials in a coloured circle.

---

### User Story 4 - Remove or Replace My Photo (Priority: P2)

A user who no longer wants a photo on the platform — or wants a different one — can remove it from the profile page with «إزالة الصورة», returning everywhere to the initials default, or replace it through the same upload-and-crop flow. Removal is owner-only, like every photo action.

**Why this priority**: A photo a user cannot take down is a photo users will not upload; the remove path (with the confirmation dialog decided in Clarify Q4-A) is part of the trust contract of the feature.

**Independent Test**: As a user with a photo, use «إزالة الصورة» on the profile page and verify the initials default returns on the profile page, in the header, and in the Volunteers list, and that the old photo is no longer served.

**Acceptance Scenarios**:

1. **Given** a user with a photo, **When** they press «إزالة الصورة» on the profile page, **Then** a confirmation dialog appears first (Clarify Q4-A); only on confirming does their avatar return to the initials default on the profile page, in the header, and in every list that shows avatars — and cancelling the dialog changes nothing.
2. **Given** a user with no photo, **When** they view the profile page, **Then** «إزالة الصورة» is not offered as an applicable action (there is nothing to remove).
3. **Given** a removed photo, **When** any client requests the user's photo afterwards, **Then** the old photo is not served — surfaces show the initials default instead.
4. **Given** any user, **When** they attempt to upload, replace, or remove **another** user's photo by any route, **Then** the server rejects the attempt — photo control belongs to the owner alone, with the single exception of admin moderation removal (FR-018, Clarify Q1-A).
5. **Given** an `admin` who removes another user's photo as moderation (FR-018), **When** the removal completes, **Then** that user shows the initials default on every surface, the user is informed that their photo was removed, and the removal is recorded in the audit trail.

---

### User Story 5 - My Role, Shown on My Profile Page (Priority: P3)

The role text that leaves the header («متطوع» for students, «عميد / منسق كلية» for deans, «مسؤول النظام» for admins) reappears where it belongs: on the profile page, as a «دورك: …» line in the account details, so a user can still see their standing in the platform without it occupying the header.

**Why this priority**: It completes the owner's header refinement — the role information is not deleted, it is relocated — and the profile page is where a user reviews their own account data.

**Independent Test**: Log in as each role, open the profile page, and verify a «دورك: …» line shows that role's existing Arabic label; verify the same label no longer appears in the header.

**Acceptance Scenarios**:

1. **Given** a student on their profile page, **When** the account details render, **Then** a «دورك: متطوع» line is shown.
2. **Given** a dean on their profile page, **When** the account details render, **Then** a «دورك: عميد / منسق كلية» line is shown.
3. **Given** an admin on their profile page, **When** the account details render, **Then** a «دورك: مسؤول النظام» line is shown.
4. **Given** any role, **When** any page renders, **Then** the role label does not appear in the header (covered by US2; restated here as this story's completion condition).

---

### Edge Cases

- **Huge image**: A very large file (for example a 50 MB, 100-megapixel camera original) must never be stored or served raw. It is either processed safely within the image pipeline's published dimension/pixel limits or rejected with a clear Arabic message; in both cases the user's previous photo (or no-photo state) is never corrupted by the attempt.
- **Non-image file**: A file that is not a decodable image (a PDF, a document, an executable renamed to `.jpg`) is rejected by decode verification with an Arabic message and nothing is stored — the file extension or declared type is never trusted on its own.
- **Transparent PNG**: A PNG with transparency (for example a logo-style portrait with a transparent background) must not produce an avatar with black or checkerboard artefacts; the saved photo composites transparent areas onto a solid background so the circle always renders as a clean photograph.
- **Animated image**: An animated image (multi-frame GIF/WebP) is stored as a single static image (its first frame); avatars are always static everywhere.
- **HEIC/HEIF image**: The default format of many phone cameras cannot be decoded by the browsers the crop flow runs in, so it is rejected before decoding with a specific Arabic message («صيغة HEIC غير مدعومة — حوّل الصورة إلى JPG وحاول مجدداً»); the user's existing photo state is unchanged. This is a recorded platform limitation, not a silent failure (Goldfish M19).
- **Very long user name in the header**: A long full name truncates with an ellipsis in the header user block; the navigation stays on one row, nothing overflows horizontally, and the full name remains visible on the profile page (see the Recorded Constraint).
- **Short or single-word names**: Initials are derived from the full name — the first letters of the first two words; a single-word name yields initials from that word — and the same derivation is used on every surface.
- **A dean's photo in scoped lists**: Deans appear in staff surfaces (for example the admin's Deans list) and students appear only inside their own faculty's scope for a dean; list membership follows the platform's existing isolation (404, never 403). Per Clarify Q3-B, the photo shown for anyone who does appear is always their real photo — faculty never masks a photo — while membership itself is unchanged.
- **Stale photo after change**: A photo replaced or removed in one tab or device must not linger indefinitely in another open session. The photo reference is **versioned** (FR-012): a replacement produces a new reference and a removal produces no reference, so already-open clients converge to the new state on their next render — the previous bytes are never served under the new reference.
- **Photo of a `pending` user**: Accounts that are not `active` cannot use the platform and therefore cannot set or change a photo until activated, consistent with every other protected area.

## Requirements *(mandatory)*

### Functional Requirements

#### Upload, Crop & Ownership
- **FR-001**: Every authenticated `active` user of all three roles (`student`, `dean`, `admin`) MUST be able to upload a profile photo from the profile page («ملفي الشخصي»), which MUST present a «الصورة الشخصية» card holding a large round avatar with a camera badge and the actions «تغيير الصورة» and «إزالة الصورة», following the approved concept design.
- **FR-002**: There MUST be exactly ONE profile photo per user. A confirmed new upload MUST replace the previous photo; the system MUST NOT keep a gallery, a history, or previous versions of a user's photo.
- **FR-003**: Uploading MUST pass through a circular-crop step in the Instagram/Facebook style: after choosing an image, the user pans and zooms it inside a circular frame and confirms; the content saved as the photo MUST be exactly what was inside the circle. Cancelling the crop step MUST save nothing and leave the existing state untouched. Per Clarify Q5-B, the crop flow MUST reject a source image that is too small with a clear Arabic message, before the crop step opens, leaving the existing photo state unchanged. The minimum-size rule (Goldfish remediation, M2/M3) is: **the source's shorter side MUST be at least 256px** — the size of the stored avatar — so legitimate photographs pass (a 1000×400 photo, a 640×480 photo, and typical WhatsApp-compressed photos all pass) while a 200×200 source fails. The rule is enforced **client-side**, where the source image exists; the crop zoom is capped per-image (research §4) so the stored 256×256 is never upscaled. The server never receives the source image — it receives the fixed 512×512 crop canvas and enforces exactly that (see FR-011); the source minimum is therefore a client-enforced quality rule, stated honestly as such.
- **FR-004**: Only the photo's owner may upload, replace, or remove it, and this MUST be enforced on the server for every photo action; any attempt to modify another user's photo MUST be rejected by the server. The single exception is admin moderation removal under FR-018 (Clarify Q1-A): an `admin` may remove another user's photo, and no other non-owner action exists — an admin can never set or replace another user's photo.

#### Profile Page & Role Line
- **FR-005**: The profile page carrying the «الصورة الشخصية» card MUST be reachable by all three roles. (Today `/me/profile` exists for students only; extending profile access to `dean` and `admin` is part of this feature's scope. The page's exact structure for staff roles is a Plan-phase decision.)
- **FR-006**: The profile page MUST display a «دورك: …» line naming the user's role with the platform's existing role labels — «متطوع» (`student`), «عميد / منسق كلية» (`dean`), «مسؤول النظام» (`admin`).

#### Header Identity
- **FR-007**: The header user block MUST show the user's avatar (their photo when one is set, otherwise the initials default) at every viewport width, together with the user's full name at viewport widths **≥1280px**. At 1024–1279px and on the mobile bar (<1024px) the block is avatar-only (owner decision A, 2026-11-30 — see the Recorded Constraint, as amended). The role label MUST NOT appear in the header for any role (it moves to the profile page — FR-006).
- **FR-008**: Clicking or tapping the header user block (the avatar or the name) MUST navigate to the profile page, for all roles, on desktop and mobile.
- **FR-009**: The header MUST keep the full navigation and the user block on one row at desktop widths **≥1280px**, with the user's name visible; a long name MUST truncate gracefully rather than wrap, push navigation out of the bar, or cause horizontal overflow (see the Recorded Constraint; the responsive mechanism is a Plan-phase decision). At 1024–1279px the user block is avatar-only (FR-007, owner decision A); the bar's pre-existing tightness below ≈1140px predates this feature and is out of its scope (Goldfish m12, resolved by decision A) — this feature MUST NOT make that range worse, which quickstart S3 verifies.

#### Default Avatar (No Photo)
- **FR-010**: When a user has no photo, every avatar surface (header, profile page, staff lists) MUST show the initials default: the initials derived from the user's full name inside a coloured circle, per the approved concepts. The same user MUST show the same initials and the same circle colour on every surface. Derivation MUST be one shared function used by every surface, with the Arabic normalisation rules written down in the Plan (research §7): whitespace/tatweel/diacritic normalisation, title tokens dropped, «عبد» compounds treated as one unit, the letter after «الـ» used for prefixed tokens, and the linked `User.fullName` as the canonical name string wherever a user account is linked. Identical names producing identical initials and colour is accepted behaviour, recorded in the Plan — the avatar renders a name, it is not a unique identifier.

#### Storage, Processing & Serving (spec-level constraints)
- **FR-011**: The photo MUST be stored inside the platform database on the user's own record, as processed image data (a data URL), following the project's settled storage architecture (owner decision, 2026-11-30). The uploaded image MUST be processed by the same server image pipeline the News feature established — decode verification plus re-encoding under published dimension/pixel/frame limits — and the raw uploaded bytes MUST never be stored or served. A file that fails decode verification, or that exceeds the pipeline's published limits, MUST be rejected with a clear Arabic message and MUST leave the existing photo state unchanged.
- **FR-012**: No list, detail, or session payload may inline photo bytes. Clients MUST receive only a photo reference when a photo exists — and no reference when none does. The reference MUST be **versioned** (Goldfish C1): it carries the photo's version (`/api/users/<id>/photo?v=<photoVersion>`, a counter incremented on every set/remove), so a replacement yields a new reference and a removal yields none; clients key their blob cache by the full versioned reference. Bytes MUST be loaded only through the authenticated photo-serving route with `ETag` revalidation; because the bytes are personal data subject to moderation removal, the route answers `Cache-Control: private, no-store` (stricter than the news pattern — face photos must not persist in a shared computer's HTTP cache; the client's in-memory blob cache performs the revalidation manually via `If-None-Match`). Loading a photo MUST go through the authenticated mechanism, never a bare unauthenticated image URL. When no photo exists, surfaces render initials and MUST NOT issue a photo request.
- **FR-013**: After a photo is uploaded, replaced, or removed, the change MUST take effect on all surfaces without re-login; after removal, the photo-serving route MUST stop serving the old photo, and after replacement it MUST serve the new photo. The versioned reference (FR-012) is the mechanism: a mounted surface holding the old reference re-renders against the new DTO state (new reference → fresh fetch; no reference → initials), so revalidation can never keep serving the previous bytes.

#### Staff Lists
- **FR-014**: The Volunteers list MUST show each volunteer's avatar (photo, or initials default) beside their name, per the approved concept. Per Clarify Q2-B, avatars MUST also appear in the applications lists («قوائم الطلبات») and in opportunity attendee / live-attendance lists («قوائم المشاركين في الفرص / الحضور المباشر»), beside each person's name, with the same photo-or-initials rule. Avatars do NOT appear in printed reports/certificates under this decision — those surfaces keep their current appearance. The admin user-management surface is governed separately by FR-018 (Goldfish C2): its rows carry the avatar plus the moderation action for every role. The full surface inventory — every person-rendering surface either included above or explicitly excluded with a reason — is recorded in the Plan (research §7).
- **FR-015**: This feature MUST NOT change any list membership or scoping: a `dean` continues to see only his own faculty's users in his lists, and cross-faculty access to every record, list, and page remains governed by the platform's existing faculty isolation (404, never 403). Per Clarify Q3-B, a photo is a platform-wide identity, not faculty-scoped data — stated plainly (Goldfish C4): **any authenticated `active` member may view any user's profile photo through the photo-serving route, whether or not that user has ever appeared in a surface visible to them**; photos are never masked by faculty. This is a deliberate, owner-decided widening of *photo visibility only*, formalised as Constitution Amendment A1 (v2.0.0, Principle III carve-out). It grants no new access to any user record, list, or page: the photo bytes are the only thing the route serves. Bulk harvesting is bounded by the per-user rate limit and the aggregate read-anomaly audit defined in FR-019.
- **FR-018**: (Clarify Q1-A) An `admin` MUST be able to remove any user's profile photo as moderation, for **any** user of any role — the admin user-management surface MUST offer the removal action on every user row, so staff (dean/admin) photos are reachable, not only students' (Goldfish C2). The removal MUST reset that user to the initials default on every surface (the admin can never set or replace another user's photo), the affected user MUST be informed that their photo was removed (per Q1-A's «تنبيه في صفحته الشخصية» — delivered by a Notification record plus a profile-page notice driven by a server flag, with a pending-notice indicator on the header avatar so staff without a bell actually encounter it; the flag is cleared **only** by the user's explicit dismissal — a later upload MUST NOT clear it unseen, Goldfish M1/M20), and the removal MUST be recorded in an audit trail (who removed whose photo, and when). The removal is **version-targeted** (Goldfish M1): it applies to the photo version the admin judged; if the user replaced the photo before the removal executes, the removal MUST NOT delete the new photo — it fails with a conflict the admin can act on. Re-uploading the **identical** image that was removed MUST be rejected (the audit trail stores the removed image's hash; Goldfish M7).
- **FR-019**: (Goldfish remediation — audit & read discipline) Every photo event that reaches a route handler MUST be audit-recorded, including failed attempts; role-forbidden moderation attempts MUST be recorded at the route layer (the 002 wrapper pattern). Attempts rejected by the global status gate before routing are **not** audit-recorded — a recorded limitation, since the gate precedes all routing platform-wide. Photo **reads** are not audit-recorded per request; instead the photo route enforces a per-authenticated-user rate limit (contracts §4) and writes one aggregate anomaly audit record per user per day when that user's distinct-photo reads exceed the recorded threshold (research §10).

#### Localization & Presentation
- **FR-016**: Every new label, button, crop-control text, toast, and validation/error message introduced by this feature MUST be in Arabic with full RTL layout, consistent with the platform's Arabic-first rule.
- **FR-017**: The profile page (including the photo card and the crop step) and the header MUST remain fully usable at a **360px** mobile viewport width with no horizontal scrolling (360px is the binding viewport criterion, as in feature 002). The same 360px no-horizontal-scroll rule applies to the list surfaces this feature adds avatars to (applications lists and live-attendance lists — Goldfish M24): staff open them on phones at the event, and the avatar column must not squeeze names/actions into horizontal scroll.

### Key Entities

- **User** (existing entity — extended): gains the profile-photo attributes on the user's own record — the processed image data (a data URL; empty means "no photo" and every surface renders the initials default), a maintained presence flag, a monotonic photo-version counter (FR-012/FR-018), and a moderation-notice timestamp (FR-018). Derived, never stored separately: the versioned photo reference (present only while a photo exists), and the initials + circle colour (derived deterministically from the user's full name, FR-010). The photo itself has no lifecycle, no approval state, and no history — it exists, is replaced, or is removed, controlled by the user it belongs to (FR-004), with admin moderation removal as the single decided exception (FR-018, Clarify Q1-A).
- **ProfilePhotoAuditRecord** (one supporting collection, Goldfish m3): the audit trail FR-018/FR-019 require — who did what to whose photo, with what result, and when (including the removed image's hash for FR-018's identical-reupload rejection). It is an audit log in the 002 `NewsAuditRecord` pattern, not a domain entity; no other entity or collection is introduced.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user of any role can go from opening their profile page to a saved, cropped photo that is visible in the header in under 1 minute (measurement: median of 3 runs with a typical phone photo, including the crop step).
- **SC-002**: 100% of users without a photo show the initials default on every avatar surface (header, profile page, Volunteers list); 0 surfaces show a broken image, an empty circle, or another user's photo.
- **SC-003**: 0 list, detail, or session payloads contain inlined photo bytes (verified by payload inspection in automated tests); the photo route returns `304` for an unchanged photo and the new bytes immediately after a replacement, and every payload's photo reference changes version on replacement and disappears on removal (FR-012).
- **SC-004**: 0 photo upload/replace/remove operations succeed for a non-owner, verified at the server (any admin-moderation capability decided in Clarify Q1 is measured separately, on its own terms).
- **SC-005**: At 1440px and 1280px desktop widths, the header keeps all navigation links plus the avatar and the user's name on one row with zero horizontal overflow and zero wrapped rows, for the widest role navigation (admin, 8 links) and a long user name.
- **SC-006**: 100% of uploads that are not decodable images, or that exceed the pipeline's published limits, are rejected with an Arabic message, and in 100% of those cases the previous photo state (photo or no photo) is unchanged.
- **SC-007**: After a user removes their photo, 100% of avatar surfaces show the initials default and the old photo is no longer served by the photo route.
- **SC-008**: The feature passes the project's full automated verification gate (lint, strict typecheck, backend tests, frontend tests) with zero failures before delivery, per the project constitution.

## Assumptions

- The profile page («ملفي الشخصي», `/me/profile`) exists today for students only; deans and admins reach it (or an equivalent profile surface carrying the same photo card and «دورك» line) as part of this feature (FR-005). How staff profile access is structured is a Plan-phase decision.
- The role labels are the platform's existing ones (`AR.roles`): «متطوع», «عميد / منسق كلية», «مسؤول النظام». The dean's faculty, currently displayed beside the role label in the header, is a header detail the Plan must place deliberately once the role label leaves the header.
- The crop produces a square image bounded by the circular frame; the stored avatar is the server pipeline's re-encoded output at an avatar-appropriate size decided in the Plan, within the News feature's published image limits (dimension/pixel/frame caps and output discipline are inherited, not re-decided).
- Photo storage in the database on the user record (FR-011) follows the owner's settled architecture decision of 2026-11-30 for all platform imagery; it is a constraint on this feature, not a choice it reopens.
- Seed/demo accounts are not required to have photos; the initials default covers them, and no seed change is required by this feature.
- Photos do not appear on certificates or printed reports: Clarify Q2 was answered B, which does not include printed documents, so those surfaces keep their current appearance. (The admin user-management list — the Deans page surface — is not a Q2-B display surface; its rows carry the avatar + moderation action under FR-018/Goldfish C2.)
- A user changing their own photo does not generate notifications and is not part of any dashboard, statistic, or report in this feature's scope. The one notification this feature introduces is the moderation-removal notice to the affected user under FR-018 (Clarify Q1-A).
- All five Clarify questions were answered in the session of 2026-11-30 (Q1 → A, Q2 → B, Q3 → B, Q4 → A, Q5 → B) and are integrated into the requirements above (FR-003, FR-004, FR-014, FR-015, FR-018, US1, US3, US4); no clarification markers remain.

## Clarification Questions (Clarify phase — answered)

The following questions were presented to the decision-maker and answered in the Clarify session of 2026-11-30 (see the Resolution note below and §Clarifications). Arabic wording is preserved verbatim as presented.

**Resolution (2026-11-30)**: All five questions were answered by the decision-maker in the Clarify session of 2026-11-30 — Q1 → A, Q2 → B, Q3 → B, Q4 → A, Q5 → B. The decisions are recorded in §Clarifications and integrated into the requirements above (FR-003, FR-004, FR-014, FR-015, FR-018; US1, US3, US4); no clarification markers remain. Two answers are broader than the specification author's recommendation — Q2 (recommendation A, answered B: applications and attendee/live lists included) and Q3 (recommendation A, answered B: photo is a platform-wide identity, never faculty-masked) — and are recorded faithfully as decided.

### Q1 — إشراف الأدمن على صور المستخدمين
**السؤال**: لو مستخدم رفع صورة شخصية غير لائقة، هل الأدمن يقدر يشيل صورة مستخدم تاني (ترجع للأحرف الافتراضية) ولا التحكم في الصورة لصاحبها بس؟
- **A**: أيوه — الأدمن يقدر يشيل صورة أي مستخدم وترجع للأحرف الافتراضية، والمستخدم يعرف إن صورته اتشالت (تنبيه في صفحته الشخصية)، والعملية تتسجل.
- **B**: لأ — التحكم في الصورة لصاحبها بس، ومحدش تاني يقدر يلمسها.
- **C**: الأدمن يقدر يشيل صور حسابات الستاف (الدين) بس، مش صور الطلاب.
- **التوصية**: **A** — المنصة جامعية رسمية والصورة بتظهر في قوائم الستاف، فلازم يبقى فيه أداة إشراف حقيقية؛ والإزالة بترجع للأحرف الافتراضية بس (مفيش استبدال بصورة تانية أبداً) وبتتسجل وبتتبلغ لصاحبها، فالمخاطرة محدودة والفايدة واضحة.

### Q2 — الصور بتظهر في قوائم إيه تانية؟
**السؤال**: غير الهيدر والصفحة الشخصية وقايمة المتطوعين (اللي في الكونسبت)، الصور الشخصية تظهر في قوائم وأسطح تانية ولا نقف عند كده؟
- **A**: قايمة المتطوعين بس (زي الكونسبت المعتمد) + الهيدر والصفحة الشخصية.
- **B**: قايمة المتطوعين + قوائم الطلبات والمشاركين في الفرص (شاشات الحضور المباشر).
- **C**: في كل مكان بيظهر فيه مستخدم: قايمة المتطوعين والطلبات والمشاركين وقايمة العمداء والتقارير المطبوعة.
- **التوصية**: **A** — ده نطاق الكونسبت المعتمد بالظبط وبيغطي أهم سطح للتعرف على الناس (قايمة المتطوعين)؛ أي توسع بعد كده قرار منفصل سهل لو ظهرت الحاجة، وبالذات التقارير المطبوعة وثائق رسمية مينفعش شكلها يتغير ضمنياً.

### Q3 — الدين بيشوف صور مين؟
**السؤال**: الدين مقيد بكليته في كل القوائم — صور المستخدمين اللي بيشوفها في قوائمه تبقى محكومة بنفس تقييد الكلية ولا الصورة هوية عامة على المنصة كلها؟
- **A**: نفس تقييد الكلية: الدين بيشوف صور مستخدمي كليته بس — ودول بس اللي بيوصلوا لقوائمه أصلاً.
- **B**: الصورة هوية عامة: الدين بيشوف صورة أي مستخدم في أي سطح مشترك حتى لو المستخدم بره كليته.
- **C**: الدين مش بيشوف صور حد تاني في القوائم (أحرف افتراضية للكل) — الصور الفعلية بتظهر للأدمن وفي هيدر صاحبها وملفه بس.
- **التوصية**: **A** — بيحافظ على عزل الكليات اللي دستور المشروع بيفرضه (مفيش أي توسيع لحدود الوصول الحالية)، وفي نفس الوقت الدين بيستفيد من الصور مع الناس اللي بيشتغل معاهم فعلاً.

### Q4 — تأكيد إزالة الصورة
**السؤال**: لما المستخدم يدوس «إزالة الصورة» في صفحته الشخصية، الإزالة تتم فوراً ولا يظهر تأكيد الأول؟
- **A**: يظهر حوار تأكيد قبل الإزالة (زي حوارات تأكيد الحذف الحالية في المنصة).
- **B**: إزالة فورية، مع إشعار (Toast) فيه زر «تراجع» لفترة قصيرة.
- **C**: إزالة فورية من غير تأكيد ولا تراجع.
- **التوصية**: **A** — متسق مع نمط تأكيدات الحذف الموجود في المنصة (حذف خبر مثلاً)، وبيمنع الإزالة بالضغط الغلط؛ وإعادة الرفع أصلاً بتمر بقصّ وتأكيد، فالحوار مش عبء على إجراء نادر.

### Q5 — حد أدنى لحجم الصورة في القص
**السؤال**: شاشة القص تستقبل أي صورة مهما كانت صغيرة الأبعاد، ولا ترفض الصور اللي أبعادها أقل من حد أدنى؟
- **A**: تستقبل أي صورة، والصور الصغيرة تتكبر لحد حجم الحفظ (وممكن تبان غير حادة).
- **B**: ترفض الصور اللي أبعادها أقل من حد أدنى (يحدده التخطيط) برسالة عربية واضحة.
- **C**: تحذر المستخدم إن الصورة صغيرة وهتبان غير واضحة، وتسمح له يكمل لو عايز.
- **التوصية**: **B** — الصورة دي واجهة المستخدم في الهيدر والقوائم طول الوقت، وصورة ضبابية بتضعف شكل منصة رسمية؛ الرفض المبكر برسالة واضحة أصدق للمستخدم من تحذير بيتداس عليه وبيسيب نتيجة وحشة دايمة.
