# Specification Quality Checklist: News Section («الأخبار»)

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-11-30
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Security Acceptance Criteria (Goldfish remediation, 2026-11-30)

Each criterion is tied to a named automated test in the phase test lists (plan.md `N-0`/`N-1`/`N-2`); none is satisfied by inspection alone.

- [x] **SSRF**: the fetch service validates scheme/host/port and all resolved A/AAAA addresses before **every** request (manual redirects, max 3 hops) and rejects private/reserved ranges, connecting only to the validated addresses via a DNS-pinning custom `lookup` — covered by a redirect-to-non-Facebook fixture test and a private-address fixture test (research §4)
- [x] **Stored XSS**: all news text fields render as plain text only, with no HTML rendering path — covered by stored-payload tests asserting payloads are stored and rendered inert (FR-024)
- [x] **Image bomb / malicious image**: every photo (fetched, uploaded, seeded) is verified by decoding, checked against dimension/pixel/frame limits, and re-encoded before storage (EXIF stripped) — covered by malformed/oversized-image tests (research §1)
- [x] **Rate limiting & abuse**: fetch-preview enforces per-admin + global rate limits, a concurrency semaphore, one shared overall deadline, and a dedup cache (values in data-model §1); read endpoints are covered by the existing global rate limiter and list paging is cursor-based — covered by limit/semaphore tests and a `429` read test (research §4, contracts §1)
- [x] **Photo cache safety**: the photo response uses `Cache-Control: private, max-age=0, must-revalidate` with `ETag`, plus `nosniff` and a restrictive CSP, so replacements/deletions take effect immediately — covered by photo-route header tests (research §1)
- [x] **Seed safety**: news seeding is a standalone insert-only command keyed by the canonical source key (zero fields overwritten on re-run, fail-closed on multiple matches), and the demo seed refuses `NODE_ENV=production` without an explicit override — covered by re-run and production-refusal tests (research §8)

## Notes

- **Closed 2026-11-30 (Clarify)**: All five questions answered (Q1 → A, Q2 → C, Q3 → A, Q4 → C, Q5 → A); decisions recorded in spec.md §Clarifications and integrated into FR-011, FR-014, FR-015, FR-016, FR-020, FR-021. Checklist re-validated: 16/16 items passing, no regressions.
- **Goldfish remediation 2026-11-30 (owner-approved)**: three zero-context reviewers attacked spec.md + plan.md; the approved amendments were applied across spec.md, plan.md, research.md, data-model.md, contracts/api-contracts.md, and quickstart.md, and the Security Acceptance Criteria section above was added. Acceptance scenarios now exist for FR-011, FR-013, FR-020, and FR-021, and FR-023 covers the detail-page back affordance.
- **Analyze remediation 2026-11-30 (owner-approved)**: a cross-artifact Analyze pass produced 24 findings; the approved fixes were applied across all package documents and tasks.md — `sharp` approved as the one new server dependency, cursor paging replacing offset paging, the `origin` field removed (provenance kept in the fetch-preview audit records), DNS-pinned SSRF transport, published fetch/image constants, deterministic extraction heuristics, an explicit audit-record schema, corrected `[P]` markers, one-page-per-activation load-more, and two added dynamic tests (T071/T072). Authorization wording corrected: the global JSON parser (2 MB) bounds body size first; authentication/authorization run before any business logic or body use.
