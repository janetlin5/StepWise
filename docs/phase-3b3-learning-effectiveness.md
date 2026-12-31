# Phase 3B.3 — learning effectiveness and pilot experience assurance

Scope: synthetic-only offline rehearsal. No student enrollment, real learner records, new analytics, paid requests, schema changes, production changes or launch authorization. The existing release manifest remains blocked. This extends the exploratory protocol in Phase 3B, rather than claiming efficacy or adding another mastery feature.

## Outcome integrity

The versioned evaluator preserves the original immediate-only indicator for compatibility; it is not a launch gate. It separately reports paired immediate gain, paired delayed gain, post-to-delayed retention among the same participants, missingness, improvement/decline distribution, and model versus calculation results. Groups of fewer than five suppress score summaries. The report bounds the possible median improvement across all baseline completers using the minimum and maximum attainable scores for missing follow-ups. These are extreme-case sensitivity bounds, not imputed scores or a confidence interval. Ceiling effects and declining component medians require review even when the total improves. Missing-baseline participants remain in the enrolled denominator, not the change analysis.

Provisional thresholds for rehearsal (not validated or owner-approved launch criteria): original 10 enrolled, 80% baseline, 70% paired immediate, and 10-point median immediate gain; also 70% delayed completion among baseline completers, 70% delayed completion among post completers, 10-point median delayed gain, no more than 10-point median post-to-delayed decline, and missingness/decline/ceiling flags. A favorable report still requires independent review. Neither observational association nor simulated data proves learning effectiveness.

Scoring calibration runs each applied form against the actual exact model matcher: correct original model, side-swapped model, incorrect numeric result, correct numerical result without the original model, unsupported notation. The prior independent arithmetic key check remains. Human reviewers must still agree on wording and scoring (including legitimate alternate representations) before real assessments, and decide how to handle unsupported notation without treating it as an error. The offline form keys remain excluded from learner-facing code. Counterbalanced forms are designed to be comparable, not proven equal in difficulty.

## Experience measurement and pilot rehearsal

Use existing no-cost guest practice and synthetic fixtures. The offline experience tool accepts named generated aggregate scenarios only. It records no events, does not access Supabase or Vercel, and must not be repurposed as a real analytics collector. For a separately approved adult pilot, propose defining the following before recruitment, with a privacy review and separate approved mechanism for data handling:

| Measure | Operational definition and interpretation |
| --- | --- |
| Activation | Invited participants begin the first learning task; denominator is all invited. Separate from account creation. |
| Return | Activated participants voluntarily return on days 2–7; denominator is activated. Don't count refreshes or required follow-up appointments. |
| Independent participation | Activated participants attempt a fresh independent check at least once. |
| Independent success | First fresh independent check passes, reported both among those attempting and among activated participants. Not proof of unaided work. |
| Help burden | Delivered hints / guided sessions with help opportunity; interpret alongside difficulty and student-selected support, not as a student grade or target to minimize. |
| Task friction | Uncompleted tasks due to navigation, errors, accessibility or confusing instructions; report scenario and denominator and review reasons. |
| Safety | Stop for critical privacy, safety, access or unexpected spend incidents regardless of other metrics. |

### Operator rehearsal checklist (no live AI)
1. Guest: start a prepared topic, request a hint, answer incorrectly and recover, finish; distinguish fresh practice from independent evidence. Leave and return; guest progress is not promised across refresh.
2. Synthetic authenticated flow (mocked integration now; real staging session only after separately approved test-account provisioning): resume saved work, request a selected hint, work a new equation, inspect independent check eligibility and due review, and verify no progress inferred from hints. Test invalid/duplicate submissions and stale or foreign session.
3. Synthetic interruption and accessibility: narrow viewport, keyboard navigation, focus, input validation, network timeout, reload, sign-out and account-switch isolation. Record blocker, expected/observed behavior, candidate SHA, and pass/fail evidence; do not collect screenshots containing personal data.
4. Independent assessment: matched-form day windows, scorer calibration, no tutoring hints or answer feedback until the assessment is finished; use only generated data in the tooling. Delayed form and results should be reviewed independently.
5. Decision review: inspect missingness, delayed retention and component outcomes, then compare activation, independent participation, help burden and friction. Never incentivize maximizing usage or minimizing help at the expense of learning. Critical incident overrides engagement metrics. No release or recruitment without the existing candidate-specific readiness gate and owner decision.

## Reproduce
- `node tools/pilot-evaluation.mjs --self-test`
- `node tools/pilot-experience.mjs balanced` (also highActivityLowIndependence, usabilityFriction, safetyStop, noActivation)
- `node --test tests/pilot-readiness.test.mjs tests/pilot-effectiveness.test.mjs`
- `node --test tests/*.test.mjs`

The actual student journey, assistive technology usability, learning outcomes and live-provider quality still require controlled validation. Do not use synthetic results as product claims. No new infrastructure or storage is required.
