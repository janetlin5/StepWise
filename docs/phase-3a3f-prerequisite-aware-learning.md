# Phase 3A.3F — prerequisite-aware adaptive learning

## Curriculum and decision policy
Use the existing server-authenticated 30-day, bounded, versioned evidence snapshot. The initial supported curriculum is intentionally narrow: one-step addition/subtraction and one-step multiplication/division are parallel foundations for two-step integer linear equations. Neither foundation is a prerequisite of the other. No changes to evidence weights, dates, existing family-specific challenge rules, account access or historical data.

The advisory path prioritizes:
1. Explicit recent foundation failures (due recovery first; matching observed two-step error is a tie-breaker).
2. A possible foundation gap suggested by a recognized recent two-step incorrect-answer signature, only when the corresponding foundation lacks recent successful evidence. This is a suggestion, not a diagnosis.
3. Two-step recovery, followed by overdue foundation retention and overdue two-step retention.
4. If advanced checks are already consistent, a harder two-step exercise. Missing separate foundation evidence does not invalidate earned challenge eligibility or imply mastery of those foundations.
5. Otherwise, first cover unchecked foundations, then foundations without successful recent evidence, then try two-step practice. One recent successful check or review is enough to *recommend trying* a composite skill; it is not mastery certification. Three distinct, spaced successful tutoring checks remain required for challenge assessments.

Recommendations never block a student's chosen topic. Unknown, expired, guided-only and legacy evidence do not become skill mastery. If the history query is unavailable, malformed or exceeds its bounded limit, existing unavailable behavior applies. No fabricated recommendations are shown when progress is unavailable. A saved review with a failed refresh suppresses stale suggestions until refreshed.

## Product integration and cost
The existing owner-scoped GET /api/mastery-check returns one versioned recommendation with bounded enum values and a UTC-day variant (no new request, DB column, stored personal record or model inference). The dashboard shows the skill, a concise reason and an optional action: start a due review through the existing authenticated, atomic review flow, or prefill a locally generated public equation in the tutor input. The learner explicitly submits it. Daily starter rotation has 60 exact examples per supported standard family, plus 60 harder two-step examples; it is shared, public and repeats after 60 days. Starters are guided, not independent assessment items. Only the public equation is included in the URL, not the student's evidence, identifiers, or answer. Recommendation/review incur no OpenAI calls; choosing ordinary AI tutoring still uses existing admitted quota and cost controls.

## Limits and validation
No new database migrations, privileges, dependencies, paid infrastructure, API routes or enrollment activation. Current staging gate remains closed; account-backed E2E with actual learners must wait for approved pilot. Tests cover cold start, gaps vs missing evidence, review priority/recovery, preserved challenge rules, owner-scoped aggregate response, exact 240 example rotation, and rendered CTA. Educational policy is provisional and requires calibration with consented pilot learners (success, time-to-recovery, retention and usability).
