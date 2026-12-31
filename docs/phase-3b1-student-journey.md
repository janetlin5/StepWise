# Phase 3B.1 — Student journey and usability assurance

Scope: draft PR, protected staging preview only. No signup, real student data, provider spend, schema change, new package, tracking, production action or merge.

## Findings and remediation

- Landing page previously implied broader demo topics and used a generic free-demo CTA. Show the four actual guest topics and clearly label the prepared conversation as illustrative, not live AI. Navigation wraps at narrow widths.
- Changing guest lessons previously reset the active lesson. Track each lesson's progress separately in React memory; switch and resume without persistence, restart only the selected topic. Compact two-column topic picker on mobile, larger answer targets, keyboard focus handoff and reversible hint controls. Full browser and assistive-technology checks remain required.
- Guided completion was a terminal screen. Offer a different, reviewed, optional multiple-choice problem on each topic, without hints, with explanatory feedback and first response locked until restart. This is low-stakes practice, not verified mastery, not the pilot's baseline/post/delayed assessment, not saved and not connected to the authenticated mastery system. Repeating the same question is not new evidence.
- Dashboard previously showed fresh work if account/history loading failed. Guests/anonymous sessions do not fetch private learning state; handle authentication failure, query errors and nonresponsive reads separately from an empty successful history. Bound reads and invalidate stale generations on sign-out, account switch or timeout. Provide retry and guest practice fallback without claiming existing work is lost.
- Upload chooser previously accepted PDFs even though the backend accepts raster image payloads, and dashboard advertised PDF support. Match the supported formats in the picker and drag/drop preflight. Reject unsupported or empty files before clearing an existing independent check, replacing a worksheet, preparing data, or dispatching an analysis request. Explain screenshot or paste workaround and identify the composer for assistive tech. Server validation, auth, staging isolation and paid gates remain unchanged. This is a client usability check, not content validation or a security boundary.

## Verification

Run `node --test tests/*.test.mjs` and `npx tsc --noEmit`. Tests cover all guest journeys, topic isolation, immutable answer, hint toggle, privacy/no network source boundary, unsupported upload paths, auth guest and anonymous paths, success, error, timeout and state clearing. Existing full database regression covers security and reconstruction. 

Manual browser acceptance checklist (protected preview, no live AI and no real student information):
- Mobile 320–390px and desktop: home navigation, practice picker, no horizontal overflow, readable instructions.
- Keyboard-only: navigate to practice, toggle hint, choose wrong and correct responses, advance, switch topics, restart one topic, finish example, answer fresh check, verify feedback focus and no answer change; refresh and verify no history.
- Guest direct dashboard access: sign-in/practice only; no private history. Confirm unavailable/retry behavior with local synthetic fixtures.
- Authenticated pilot later: verify session resume, account-switch isolation, image chooser/drop with synthetic raster and rejected PDF, preserved draft/independent-check state, error/retry, and keyboard/screen reader checks. Do not trigger paid AI. 
- No new storage, cookies, analytics, network calls or provider spend are introduced by the guest journey; only existing navigation and static local application assets. No actual student efficacy or accessibility conformance is claimed by automated tests.
