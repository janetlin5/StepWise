# Phase 3C.2 — personalized explanation strategies
Staging draft only. This phase adapts the kind of support, not a presumed
learning style or student ability. Existing guest practice remains free and
deterministic; account tutoring retains all eligibility, safety, moderation,
budget, and idempotency gates.

- Students can explicitly select Visual Explanation (a text representation,
  not generated imagery) or Explain a different way. Opening Hints does not
  dispatch a request. Alternative explanations are explicit ordinary tutoring
  turns, not automatic retries or extra provider calls.
- A specific why/how question gets a direct explanation. Explicit hint levels
  override difficulty signals. Repeated confusion or requested re-explanation
  rotates concept, separate worked example, text representation, and smaller
  substep, with one focused optional question. An unrelated turn does not
  trigger escalation. No full solution or invented visual is requested.
- The last selected strategy is one versioned enum in the existing owned
  session thread; only a matching stored problem is eligible for reuse.
  It is replaced or cleared on the next successful turn. Worksheet turns
  do not reuse this strategy. It is a pacing cue, not proof of what the
  model delivered or a durable learner preference. No migration, new query,
  new profile attribute, or data collection mechanism.
- Answer checks, independent mastery evidence, and practice generation keep
  their existing semantics. Guided help is not independent verification.
  The new re-explanation button is unavailable while an independent check
  is pending. Unknown hint values are rejected before the usage reservation.
- Verification: unit and mocked route tests exercise rotation, explicit
  preferences, stored-pin isolation, invalid values, evidence boundaries,
  and the existing metering path. Synthetic Chromium checks the real control
  and network request without touching hosted APIs or using provider tokens.
  Model prompt behavior is checked, not a guarantee of correctness or
  effectiveness of generated explanations. Human-reviewed pilot evaluations
  across subjects and learner needs remain necessary before launch.
