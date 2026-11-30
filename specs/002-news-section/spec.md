# Feature Specification: News Section («الأخبار») — Volunteering News from the University Facebook Page

**Feature Branch**: `002-news-section`

**Created**: 2026-11-30

**Status**: Clarified (Clarify session 2026-11-30 complete; Goldfish remediation applied; Analyze remediation applied — see the notes below)

**Input**: User description: "Add a News section («الأخبار») to the Dorak volunteering platform, modelled on the news sections of other websites and sourced from the university's Facebook volunteering posts. Each Facebook post becomes a news item with the post's photo(s), its DATE, a short summary on the news cards, and the full post text on the news detail page with a «المصدر» link to the original Facebook post. News can be added two ways: (a) fetch from a Facebook post link — the system prepares an auto-draft that a human reviews and edits before publishing, never auto-published; (b) full manual addition. Initial content is the 5 Facebook posts supplied by the supervisor. The approved concept design (real-site simulation screenshots: listing, detail, admin add-form, desktop + 390px mobile) is the visual reference for this feature."

## Goldfish Remediation Note (2026-11-30)

This specification (together with plan.md, research.md, data-model.md, contracts/api-contracts.md, quickstart.md, and checklists/requirements.md) was amended after the Goldfish review round of 2026-11-30, in which three fresh zero-context reviewers attacked the Specify/Clarify/Plan documents. The amendments — covering the authenticated photo-display mechanism, SSRF hardening of the fetch service, pagination, ordering/marker determinism, field length limits, canonical duplicate matching, PATCH semantics, fetch correctness and failure taxonomy, seed safety, photo caching and image safety, plain-text rendering, audit trail, excerpt rules, navigation active states, and acceptance-criteria completeness — were approved by the feature owner before being applied. The amendments are integrated into the relevant sections and requirements below rather than appended as a separate chapter.

## Analyze Remediation Note (2026-11-30)

After the Tasks phase, a cross-artifact Analyze pass (spec ↔ plan ↔ tasks ↔ constitution) produced 24 findings (4 critical, 12 major, 8 minor); the owner approved the remediation, including three design decisions: (1) `sharp` is approved as the one new server dependency, providing the image decode-verify + re-encode codec the Goldfish image-safety rule requires; (2) list paging is **cursor-based** (an opaque cursor over the `date, createdAt, _id` ordering) instead of offset-based, so the FR-001 promise that every published item stays reachable holds at any collection size; (3) the `origin` field is **removed entirely** — provenance for fetched content is preserved by the fetch-preview audit records instead. The remaining findings (SSRF transport via DNS-pinned Node `https`/`http`, a published constants table for all fetch limits and deadlines, deterministic extraction heuristics, an explicit audit-record schema, corrected `[P]` markers and load-more semantics, and the missing dynamic marker/home-block tests) are integrated into the relevant sections below and into plan.md, research.md, data-model.md, contracts/api-contracts.md, quickstart.md, and tasks.md.

## Clarifications

### Session 2026-11-30

- Q: مين يقدر يضيف ويدير الأخبار (إضافة / تعديل / حذف / جلب من لينك)؟ → A: الأدمن (Admin) بس — الدين والطلاب قراءة فقط، والمنع مفروض على السيرفر لكل عمليات الإدارة (FR-014).
- Q: شريط التنقل السفلي على الموبايل بيستوعب ٥ خانات بالظبط و«الأخبار» مش منهم حالياً — نوصل للأخبار من الموبايل إزاي؟ → A: نضيف خانة «المزيد» في الشريط (زي نمط شريط الستاف) و«الأخبار» تبقى جواها — مش خانة مباشرة سادسة (FR-021).
- Q: هل يظهر بلوك أخبار في الصفحة الرئيسية للطالب ولا الأخبار صفحة لوحدها بس؟ → A: أيوه — بلوك «أحدث الأخبار» في رئيسية الطالب فيه أحدث ٣ أخبار ولينك «كل الأخبار» (FR-020).
- Q: لو الجلب من لينك الفيسبوك رجّع مقتطف قصير من نص البوست مش النص الكامل — نتصرف إزاي؟ → A: يتنشر المقتطف، بس الخبر يتعلم بعلم `isExcerpt` وصفحة الخبر لازم تظهر تنبيه واضح «هذا مقتطف من الخبر — التفاصيل الكاملة في المصدر» مع لينك المصدر (FR-016).
- Q: بعد ما الخبر يتنشر، إيه قواعد التعديل والحذف وحالة المسودة؟ → A: التعديل والحذف مسموحين في أي وقت، ومفيش حالة مسودة محفوظة — الحفظ يعني النشر فوراً؛ وبيانات الجلب من اللينك تعيش في الفورم بس (من غير حفظ) لحد ما الأدمن يحفظ صراحةً (FR-015).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Browse the Volunteering News Listing (Priority: P1)

Any logged-in member of the platform (student, dean, or admin) opens the «الأخبار» section and sees the university's volunteering news as a grid of cards, newest first. Each card shows the post's photo, its date, a headline, and a short summary, with a clear «اقرأ الخبر» affordance. The single newest item carries an «أحدث خبر» marker so members immediately spot the latest announcement.

**Why this priority**: The listing is the section's front door — the supervisor's core request is that volunteering news from the university's Facebook page becomes visible inside the platform in a familiar news-site layout.

**Independent Test**: Log in as a student, open «الأخبار», and verify the seeded news items appear as cards ordered newest first, each displaying a photo, an `ar-EG` formatted date, a title, and a summary, with «أحدث خبر» shown only on the newest item.

**Acceptance Scenarios**:

1. **Given** an authenticated active user of any role, **When** they open the «الأخبار» page, **Then** all published news items are listed newest first by news date, each card showing the item's photo, date, title, and short summary.
2. **Given** a listing with multiple news items, **When** the listing renders, **Then** exactly one item — the newest by date — carries the «أحدث خبر» marker.
3. **Given** an authenticated user on a 360px-wide mobile screen (the binding viewport criterion), **When** they open «الأخبار», **Then** the cards stack in a single readable column with no horizontal scrolling and the date remains visible on every card.
4. **Given** no news items have been published yet, **When** a user opens «الأخبار», **Then** an Arabic empty state is shown instead of a blank page or an error.
5. **Given** an unauthenticated visitor or a user whose account is `pending`, `rejected`, or `disabled`, **When** they attempt to open the news pages, **Then** access is denied exactly as for every other protected area of the platform.
6. **Given** more published news items than one page of results (more than 50), **When** a member scrolls the listing and uses the «تحميل المزيد» affordance, **Then** further pages load in the same newest-first order until every published item is reachable — no item is cut off by the page size.
7. **Given** a published news item whose date is later than today, **When** the listing renders, **Then** the item is visible immediately and sorts first by its recorded date (accepted as entered — see Edge Cases).
8. **Given** at least one published news item, **When** a student opens their home page, **Then** an «أحدث الأخبار» block shows the latest 3 items (photo, date, title) with a «كل الأخبار» link; **Given** no published items, **Then** the block is hidden entirely (FR-020).
9. **Given** a student on a mobile device, **When** they open the dock's «المزيد» sheet, **Then** «الأخبار» is reachable from the sheet and «الأخبار» never appears as a sixth direct dock item (FR-021).

---

### User Story 2 - Read a Full News Article (Priority: P1)

A member taps a news card and lands on the article page: the photo at full width, the date, the headline, and the complete text of the original post, ending with a «المصدر» line that links back to the original Facebook post so readers can verify the source and follow the university page.

**Why this priority**: Cards deliberately carry only a summary; the detail page is where the full announcement (dates, names, instructions) is read, and the source link keeps the content attributable to the university's official page.

**Independent Test**: From the listing, open any news item and verify the full text is displayed with the photo and date, and that the «المصدر» link points to the exact original Facebook post URL stored for that item.

**Acceptance Scenarios**:

1. **Given** a published news item, **When** a member opens its detail page, **Then** the page shows the full-width photo, the `ar-EG` date, the title, and the item's full text.
2. **Given** a news item with a recorded source, **When** the detail page renders, **Then** a «المصدر: صفحة الجامعة على فيسبوك» line is displayed and links to the original Facebook post.
3. **Given** a member reading an article, **When** they use the back affordance («كل الأخبار»), **Then** they return to the listing.
4. **Given** a news item that has been removed or never existed, **When** a member opens its detail address directly, **Then** they receive a not-found response rather than another item's content.

---

### User Story 3 - Publish News Fetched from a Facebook Post Link (Priority: P1)

An authorized manager pastes a Facebook post link into the «إضافة خبر» form and presses «جلب البيانات». The system attempts to extract the post's photo, date, headline, and text and pre-fills the form with what it finds. Nothing is saved at this point: the fetched values live only in the form (there is no stored draft state — Clarify Q5), and the item is created only when the manager reviews every field, edits anything that is missing or wrong, and explicitly saves — saving publishes immediately. Nothing fetched from a link is ever published automatically. When Facebook blocks or cannot serve the extraction, the manager gets a clear Arabic message and can continue with manual entry in the same form without losing the pasted link.

**Why this priority**: This is the supervisor's day-to-day workflow — most news originates as Facebook posts, and link fetching removes retyping while the mandatory human review guarantees nothing partial, wrong, or unvetted ever reaches students.

**Independent Test**: As an admin, paste one of the supplied Facebook post links, run the fetch, verify the form is pre-filled with the post's photo, date, and text while nothing has been saved or published yet, edit the summary, save, and confirm the item then appears at the correct position in the public listing.

**Acceptance Scenarios**:

1. **Given** an authorized manager on the add-news form, **When** they submit a valid Facebook post link for fetching, **Then** the system attempts extraction and pre-fills the title, date, photo, summary, and full-text fields with whatever was retrieved, without saving or publishing anything.
2. **Given** a form pre-filled by a successful fetch, **When** the manager reviews and edits the fields and saves, **Then** the news item is created and becomes visible in the listing ordered by its date.
3. **Given** a fetch attempt that Facebook blocks or that returns no usable data, **When** the extraction fails, **Then** the manager sees a clear Arabic failure message, the form remains usable for manual entry, and no item is created or published.
4. **Given** a link that is not a Facebook post link, **When** the manager submits it for fetching, **Then** the system rejects it with an Arabic validation message and performs no publication.
5. **Given** any fetched content, **When** the manager has not explicitly confirmed publishing, **Then** the item is never visible to readers — there is no automatic publication path.
6. **Given** a fetch that returns only part of the post (for example a missing photo, a missing date, or an excerpt instead of the full text), **When** the form is pre-filled, **Then** each missing or partial part is visibly flagged in the form so the manager knows exactly what to complete before publishing (FR-011).

---

### User Story 4 - Manage News Manually (Create, Edit, Delete) (Priority: P2)

An authorized manager can create a news item entirely by hand — title, date, photo, summary, full text, and an optional source link — for announcements that did not come from Facebook or whose fetch failed. The manager can later correct a published item's fields or remove an item that should no longer be shown.

**Why this priority**: Manual entry is the guaranteed fallback that keeps the section useful even when Facebook is unreachable, and editing/deleting keeps published content accurate over time.

**Independent Test**: As an admin, create a news item fully manually, verify it appears in the listing with the entered date and photo, edit its title, verify the change is reflected on the detail page, then delete it and verify it no longer appears anywhere.

**Acceptance Scenarios**:

1. **Given** an authorized manager, **When** they submit a complete manual news entry (title, date, photo, summary, full text), **Then** the item is published and appears in the listing ordered by its date.
2. **Given** a manual entry missing a required field, **When** the manager submits it, **Then** submission is blocked with Arabic validation messages naming the missing fields and nothing is saved.
3. **Given** a published news item, **When** the manager edits and saves any of its fields, **Then** readers see the updated values on both the card and the detail page.
4. **Given** a published news item, **When** the manager deletes it after confirmation, **Then** the item disappears from the listing and its detail address returns not-found.
5. **Given** a user without news-management permission, **When** they attempt any create, edit, delete, or fetch action by any route, **Then** the server rejects the attempt — management controls are enforced on the server, not merely hidden in the interface.
6. **Given** a manager creating an item whose source link duplicates an existing item's source, **When** they enter the link in the form, **Then** a duplicate-source warning is shown before saving; the item is created only if the manager proceeds despite the warning (FR-013).
7. **Given** a published item whose date the manager edits so it becomes the newest (or oldest) item, **When** the listing re-renders, **Then** the «أحدث خبر» marker and the home block's latest-3 membership follow the new ordering immediately.
8. **Given** the newest published item, **When** the manager deletes it, **Then** the «أحدث خبر» marker passes to the next-newest item and the home block backfills with the next item in order.

---

### User Story 5 - Initial Content: The Supervisor's Five Facebook Posts (Priority: P2)

The section launches with the five volunteering posts the supervisor supplied from the university's Facebook page, each converted into a news item carrying its real photo, its real date, a summary on the card, and its text on the detail page with the source link back to the post.

**Why this priority**: The supervisor provided these posts as the section's data; an empty section at launch would fail the request even if all mechanics work.

**Independent Test**: After delivery, open «الأخبار» and verify all five supplied posts are present as published news items, ordered by their real post dates, each opening to a detail page whose «المصدر» link matches the supplied URL.

**Acceptance Scenarios**:

1. **Given** the delivered system, **When** any member opens «الأخبار», **Then** the five supplied posts are present as published news items with their real photos and real dates, newest first.
2. **Given** any of the five seeded items, **When** a member opens its detail page, **Then** the «المصدر» link equals the exact supplied Facebook URL for that post.

---

### Edge Cases

- **Facebook serves only an excerpt**: Publicly reachable post data may contain only a shortened excerpt of the full text rather than the complete post. The pre-filled form must make clear to the manager what was actually retrieved; per Clarify Q4 the manager may publish the excerpt, the item is then flagged `isExcerpt`, and its detail page shows a clear notice that the text is an excerpt with the «المصدر» link to the full post — an excerpt is never silently presented as the full text.
- **Post with multiple photos**: When a post carries several photos, the news item uses the post's primary (first) photo; the remaining photos are out of scope for this feature.
- **Post with no photo**: If extraction finds no photo, the form must flag the missing photo so the manager can supply one manually before publishing; a published card always has a photo.
- **Duplicate source link**: Adding a news item whose source link matches an already-existing item must warn the manager instead of silently creating a duplicate.
- **Source post later edited or deleted on Facebook**: News already published in the platform is unaffected — the platform keeps its own copy of the photo and text captured at creation time.
- **Very long post text**: Long texts render fully on the detail page; card summaries remain truncated to the short summary field and never overflow the card layout.
- **News date in the future**: A date later than today is accepted as entered (announcements may be prepared ahead). Future-dated items are **immediately visible** — there is no scheduling or hidden-until-date behaviour — and ordering remains strictly by the recorded date, so a future-dated item sorts first and carries the «أحدث خبر» marker until a newer item appears.
- **Fetch of a private or login-walled post**: Treated as a failed fetch (clear Arabic message, manual fallback), never as a crash or a partial silent import.

## Requirements *(mandatory)*

### Functional Requirements

#### Reading: Listing & Detail
- **FR-001**: The system MUST provide a news listing page («الأخبار») showing every published news item as a card containing the item's photo, its date formatted in `ar-EG`, its title, and its short summary, ordered newest first by news date. The whole card MUST be the link/tap target to the item's detail page. When more items exist than one page of results, the listing MUST keep loading further pages («تحميل المزيد» — one page per activation) via **cursor paging** over the newest-first ordering until every published item is reachable — no item may be cut off by the page size, at any collection size.
- **FR-002**: The system MUST mark exactly the newest published item with an «أحدث خبر» marker on the listing. The marker is a server-computed flag on the single global newest item (ordering: news date desc, creation time desc, id desc as the final tie-breaker), independent of which page of results is being viewed; the student-home block carries no marker.
- **FR-003**: The system MUST provide a news detail page per published item showing the full-width photo, the `ar-EG` date, the title, and the item's full text, plus a «المصدر» line linking to the item's original post whenever a source link is recorded. The source line is labelled «المصدر: صفحة الجامعة على فيسبوك» only when the source link is a Facebook URL; for any other host the label is the generic «المصدر».
- **FR-004**: Reading news (listing and detail) MUST be available to every authenticated `active` user of all three roles (`student`, `dean`, `admin`); unauthenticated visitors and `pending`/`rejected`/`disabled` accounts MUST be denied, consistent with the platform's existing access rules.
- **FR-005**: When no news is published, the listing MUST show an Arabic empty state; a request for a non-existent or removed news item MUST return a not-found response. A load failure (server or network error) on the listing or the detail page MUST show a distinct Arabic error state with a retry action — never the empty state and never a blank page.
- **FR-006**: News content is university-wide: the same published items MUST be shown to members of every faculty with no faculty filtering or scoping.

#### Discovery: Home Block & Navigation
- **FR-020**: The student home page MUST show an «أحدث الأخبار» block containing the latest 3 published news items (photo, date, title) with a «كل الأخبار» link to the listing page, placed after the work sections so it never displaces the work-first layout; the block MUST be hidden entirely when no news is published (Clarify Q3). While the block loads, it MUST render a reserved-height skeleton placeholder so the home layout does not jump when the items arrive.
- **FR-021**: On mobile, the student bottom dock MUST gain a «المزيد» overflow item following the existing staff pattern, and «الأخبار» MUST be reachable from the overflow sheet; «الأخبار» MUST NOT be added as a sixth direct dock item. On desktop, «الأخبار» MUST appear in the top navigation for all roles (Clarify Q2). The «المزيد» dock button and the sheet's rows MUST show a clear active state whenever the current route is one of the sheet's routes (including «الأخبار» and «لوحتي»).

#### Management: Creation via Link Fetch
- **FR-007**: The system MUST allow an authorized manager to submit a Facebook post link and request data extraction, which attempts to retrieve the post's photo, date, headline/title, and text and pre-fills the add-news form with whatever was retrieved. Fetched values are held only in the form and MUST NOT be persisted in any form until the manager explicitly saves the item (FR-008, FR-015). Date extraction is best-effort: the fetch tries `article:published_time` and equivalent page metadata, and when the post exposes no machine-readable date the preview flags the date as missing (`DATE_MISSING`) and the manager enters the date manually — a missing machine-readable date is an expected outcome for some posts, not a fetch failure (research §2).
- **FR-008**: Content obtained by link fetching MUST NEVER be published automatically; publication requires the manager's explicit review, editing, and confirmation.
- **FR-009**: When extraction fails, is blocked by Facebook, or yields no usable data, the system MUST present a clear Arabic failure message and MUST leave the manager able to complete the same form manually; no news item may be created by a failed fetch.
- **FR-010**: The system MUST validate that a submitted fetch link is a Facebook post link and reject anything else with an Arabic validation message.
- **FR-011**: When a fetch yields only part of the post (for example an excerpt instead of the full text, or no photo), the form MUST visibly indicate which parts are missing or partial so the manager can complete them before publishing. When the retrieved text is an excerpt rather than the full post text, the item MUST carry the `isExcerpt` flag so the detail page can show the excerpt notice (FR-016); the manager may clear the flag after completing the full text manually.

#### Management: Manual Entry, Editing & Deletion
- **FR-012**: The system MUST allow an authorized manager to create a news item manually with title, date, photo, short summary, full text, and an optional source link, and MUST block submission with Arabic validation messages when a required field (title, date, photo, summary, full text) is missing.
- **FR-013**: The system MUST warn the manager when a new item's source link duplicates an existing item's source link, instead of silently creating a duplicate. Duplicate matching MUST use a canonical source key computed by **deterministic normalization only** (scheme/host lowercased, trailing slash stripped, tracking parameters such as `fbclid`/`utm_*` stripped, and the `/share/p/<id>/` and `/share/<id>/` path forms normalized to a share key) — no network resolution is performed and no share→canonical mapping exists; the item keeps and displays its original link. The system honestly cannot detect every duplicate: the same post submitted as a share link versus its canonical permalink produces different keys and may not be flagged.
- **FR-014**: News management (fetch, create, edit, delete) MUST be restricted to the `admin` role only and enforced on the server for every management action; `dean` and `student` users are read-only for news (Clarify Q1).
- **FR-015**: An admin MUST be able to edit a published item's fields at any time and to delete a published item after confirmation. Items MUST NOT have a persisted draft state: saving an item publishes it immediately, and content that is not yet saved (including fetched form data) exists only in the form (Clarify Q5). Every management action (create, update, delete, and fetch attempts) MUST be recorded in an immutable audit trail capturing the actor, the action, the item, the timestamp, the result, and the names of the changed fields (never photo data).
- **FR-016**: When extraction returns only an excerpt of the post text, the admin MAY publish the item with the excerpt as its body, provided the item is flagged `isExcerpt` and its detail page MUST display a clear notice — «هذا مقتطف من الخبر — التفاصيل الكاملة في المصدر» — together with the «المصدر» link to the original post (Clarify Q4). An item flagged `isExcerpt` MUST have a source link recorded (the notice points readers to it), enforced as a cross-field validation rule. The excerpt notice MUST be placed directly under the detail page's title/date header and before the body text.

#### Initial Content
- **FR-017**: The delivered feature MUST include the five supervisor-supplied Facebook posts as published news items, each with its real photo, its real post date, a card summary, its text, and its source link:
  1. https://www.facebook.com/share/p/1JSGmP8dew/
  2. https://www.facebook.com/share/1A1bE8R9BR/
  3. https://www.facebook.com/share/152BGEFJhse/
  4. https://www.facebook.com/share/p/1AVcv5pfRD
  5. https://www.facebook.com/share/p/1A9ewi6Kun

#### Localization & Presentation
- **FR-018**: Every news-related label, button, placeholder, validation message, error message, and empty state MUST be in Arabic with full RTL layout, and all displayed dates MUST use `ar-EG` formatting, consistent with the platform's Arabic-first rule; stored timestamps remain in UTC.
- **FR-019**: The news listing and detail pages MUST remain fully readable and operable at a **360px** mobile viewport width with no horizontal scrolling (360px is the binding viewport criterion everywhere in this feature), following the approved concept design as the visual reference. Card photos MUST render at a fixed 16/10 aspect ratio with cover cropping; the detail photo MUST render full-width with a capped height and cover cropping. Every news image's alternative text MUST be the item's title, and the date MUST always be rendered as real text, never baked into an image. The detail page body MUST preserve the text's paragraph and line breaks and MUST break over-long unbroken strings (long URLs, hashtags) so they never overflow the viewport.

#### Field Limits, Back Navigation & Text Rendering
- **FR-022**: News text fields have published length limits: title ≤ 200 characters, summary ≤ 300 characters, body ≤ 20,000 characters. The management form MUST show a live character counter for each limited field, and submitting a value over its limit MUST be rejected with an Arabic validation message — over-limit text is never silently truncated, **except** the server-derived summary suggestion produced by a fetch, which falls back to a hard character truncate when no word boundary exists (for example a spaceless long URL or hashtag) so it can never produce an empty or over-limit summary.
- **FR-023**: The news detail page MUST provide a back affordance («كل الأخبار») that returns the reader to the listing.
- **FR-024**: All news text fields (title, summary, body) MUST be rendered as plain text only. There MUST be no HTML rendering path for news content anywhere in the feature, so markup or script payloads stored in a field can never execute in a reader's browser.

### Key Entities

- **NewsItem**: Represents one published news article (no draft state exists — Clarify Q5). Key attributes: title (headline, ≤ 200 chars), summary (short text shown on cards, ≤ 300 chars), body (full text shown on the detail page, ≤ 20,000 chars), photo (the post's primary image, kept with the item), date (the news/post date displayed to readers), sourceUrl (link to the original post, optional for purely manual items but required when `isExcerpt` is true), sourceKey (the deterministic normalized form of the source link used for duplicate matching; the original link is what is displayed), isExcerpt (true when the body is an excerpt of the source post rather than its full text, driving the detail-page excerpt notice), createdBy (the admin who created it), updatedBy (the admin who last modified it), and creation/update timestamps. No `origin` field is stored: provenance for fetched content is preserved by the fetch-preview audit records, which log every fetch attempt against the submitted link's source key.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member can go from a main page to reading a full news article in at most 2 taps/clicks from the desktop navigation, the student-home «أحدث الأخبار» block, or the listing itself (listing → article). The mobile dock path is honestly 3 taps (open «المزيد» → tap «الأخبار» → tap the article) and is measured as such.
- **SC-002**: 100% of published news cards display a photo, an `ar-EG` date, a title, and a summary; 100% of listings are ordered newest first with exactly one «أحدث خبر» marker on the `/news` listing whenever at least one item exists; the home block carries no marker.
- **SC-003**: When extraction succeeds, an authorized manager can take a Facebook post link to a published news item in under 3 minutes. Measurement protocol: the clock runs from pasting the link to the successful save on a successful fetch, taking the median of 3 runs; time the manager spends manually completing the full text is excluded.
- **SC-004**: 100% of failed or blocked fetch attempts end with a clear Arabic message and an intact manual-entry path; 0 items are ever published automatically or created by a failed fetch.
- **SC-005**: 0 news-management actions (fetch, create, edit, delete) succeed for users without management permission, verified at the server; 100% of read access is limited to authenticated `active` accounts.
- **SC-006**: All 5 supervisor-supplied posts are present as published news items with their real dates and photos at delivery, each detail page's «المصدر» link matching the supplied URL exactly.
- **SC-007**: 100% of news screens (listing, detail, management form) render fully in Arabic RTL and remain usable at 360px viewport width with zero horizontal scrolling.
- **SC-008**: The feature passes the project's full automated verification gate (lint, strict typecheck, backend tests, frontend tests) with zero failures before delivery, per the project constitution.

## Assumptions

- News management is restricted to the `admin` role only (decided in Clarify Q1, 2026-11-30); deans and students are readers.
- News is a single university-wide stream: items are not targeted at, or filtered by, faculty, category, or interest.
- The date shown for a news item is the original post's date (editable by the manager), and listing order follows that date, not the date the item was entered into the platform.
- A news item's photo and text are captured into the platform at creation time, so later edits or deletion of the source Facebook post do not change or break published news.
- Link extraction is best-effort against what Facebook publicly serves for a post link; the platform holds no Facebook account, page access, or API credentials, so some posts may only yield partial data (see Edge Cases) and the manual path is the guaranteed fallback.
- The approved concept design (real-site simulation: listing, detail, and admin add-form on desktop, plus listing and detail at 390px mobile) is the visual reference for layout and styling; behaviour not shown in the concepts follows this specification.
- News items do not generate notifications, do not appear in dashboards or reports, and carry no comments, likes, or sharing features in this feature's scope.
- News surfaces on the student home page as an «أحدث الأخبار» block (latest 3) and is reached on mobile through a «المزيد» overflow item in the student dock (decided in Clarify Q2/Q3, 2026-11-30; see FR-020, FR-021).
- Moving «لوحتي» (`/me`) into the student dock's «المزيد» sheet assumes it is the least-tapped of the current dock items; this is an explicit assumption to validate against real usage after launch, not a measured fact.

## Clarification Questions (Clarify phase — answered)

The following questions were presented to the decision-maker and answered in the Clarify session of 2026-11-30 (see the Resolution note below and §Clarifications). Arabic wording is preserved verbatim as presented.

**Resolution (2026-11-30)**: All five questions were answered by the decision-maker in the Clarify session of 2026-11-30 — Q1 → A, Q2 → C, Q3 → A, Q4 → C, Q5 → A. The decisions are recorded in §Clarifications and integrated into the requirements above (FR-011, FR-014, FR-015, FR-016, FR-020, FR-021); no clarification markers remain.

### Q1 — صلاحيات إدارة الأخبار
**السؤال**: مين يقدر يضيف ويدير الأخبار (إضافة / تعديل / حذف / جلب من لينك)؟
- **A**: الأدمن (Admin) بس — وباقي الأدوار (الدين والطلاب) قراءة فقط.
- **B**: الأدمن والدين (Dean) — كل واحد يقدر يضيف ويدير الأخبار.
- **C**: الأدمن والدين، بس الدين يقدر يعدل ويحذف الأخبار اللي هو ضافها بس.

### Q2 — مكان «الأخبار» في شريط الموبايل السفلي
**السؤال**: شريط التنقل السفلي على الموبايل بيستوعب ٥ خانات بالظبط و«الأخبار» مش منهم حالياً — نوصل للأخبار من الموبايل إزاي؟
- **A**: الأخبار مش في الشريط السفلي — تتفتح من الصفحة الرئيسية ومن الهيدر بس.
- **B**: نستبدل خانة موجودة في الشريط بخانة «الأخبار» (يتحدد أنهي خانة).
- **C**: نضيف خانة «المزيد» في الشريط (زي نمط شريط الستاف) والأخبار تبقى جواها.

### Q3 — ظهور الأخبار في الصفحة الرئيسية للطالب
**السؤال**: هل يظهر بلوك أخبار في الصفحة الرئيسية للطالب (مثلاً أحدث ٣ أخبار) ولا الأخبار صفحة لوحدها بس؟
- **A**: أيوه — بلوك «أحدث الأخبار» في الرئيسية فيه أحدث ٣ أخبار ولينك «كل الأخبار».
- **B**: لأ — الأخبار صفحة مستقلة بس من غير بلوك في الرئيسية.

### Q4 — النص المجلوب ناقص (مقتطف فقط)
**السؤال**: لو الجلب من لينك الفيسبوك رجّع مقتطف قصير من نص البوست مش النص الكامل — نتصرف إزاي؟
- **A**: الأدمن يقدر ينشر المقتطف زي ما هو مع لينك «المصدر» للبوست الأصلي.
- **B**: الخبر يفضل مسودة ومايتنشرش غير لما الأدمن يكمل النص الكامل يدوياً.
- **C**: يتنشر المقتطف بس يظهر تنبيه واضح في صفحة الخبر إن ده مقتطف والتفاصيل في المصدر.

### Q5 — التعديل والحذف والمسودات بعد النشر
**السؤال**: بعد ما الخبر يتنشر، إيه قواعد التعديل والحذف وحالة المسودة؟
- **A**: التعديل والحذف مسموحين في أي وقت، ومفيش حالة مسودة (الخبر بيتنشر فوراً عند الحفظ).
- **B**: التعديل والحذف مسموحين، وفيه حالة مسودة — الخبر يتحفظ من غير ما يظهر للناس لحد ما الأدمن ينشره.
- **C**: التعديل مسموح، والحذف لأ — بدل الحذف فيه «إخفاء» للخبر من القائمة.
