# Phase 3C.3 — knowledge-gap detection and targeted reinforcement

Protected staging candidate only. No production, enrollment, provider
activation, migrations, new infrastructure, API endpoints, storage, or
additional database queries. The existing owner-scoped mastery endpoint,
eligibility gates, read bounds and retention lifecycle remain authoritative.

## Evidence and recovery
- Derive one bounded `gapEvidence` enum per supported equation family from the
  existing verified 30-day evidence window. Missing/legacy history is not an
  inferred gap. A score below two of two indicates recent difficulty on the
  sampled check only; unsupported or malformed evidence is not scored.
- Repeated difficulty requires two failed independent tutoring checks from
  distinct sessions at least 24 hours apart without an intervening successful
  check/review. Repeated submissions, review chains, guided practice, and
  client profile or usage signals do not establish recurrence. The 24-hour
  rule is provisional and is not a validated diagnosis.
- A subsequent perfect check or review indicates observed recovery, not
  permanent resolution or a claim of unassisted mastery. Subsequent failure
  returns to the current difficulty state. No historical rewrite or new
  persistent learner label.
- A due foundation review remains first priority. When due status is equal,
  repeated direct failure takes precedence over an isolated observation,
  then the existing observed-error tie-break. The existing challenge
  eligibility, cooldowns, and independent assessment semantics are unchanged.
  Sibling skills and composite skill results remain separate.

## Guided reinforcement
The dashboard offers optional local, guided examples for recovery or a
possible prerequisite gap, alongside the existing review and ordinary tutor
actions. Three algebra families use public arithmetic starter rotation:
two distinct equations, a first-operation choice, and a substitution/solution
step with explanatory feedback. Applied-check results separately offer
modeling or calculation drills only for a dimension scoring below two of two.
No student-entered raw text, persistent answer, mastery credit, new model
call, or usage reservation. The two examples are public instructional
material and are not independent assessment items. The current day variant
is public; changing it does not affect mastery. Busy, pending, unavailable
or stale refresh states suppress or disable the relevant activity. Account
changes unmount the drills. Choosing local practice does not start a review
or modify the dashboard's verified status.

## Verification and limits
Tests exercise separated sessions and elapsed time, duplicate/legacy/foreign
rows, same-session review chains, recovery and recurrence, missing/expired
evidence, ownership and no new writes, recommendation priorities and exact
arithmetic across 180 algebra and 120 applied guided variants. Synthetic
browser exercises opt-in reinforcement, error correction, completion, applied
modeling, mobile layout, no AI dispatch and account logout isolation.
This phase covers supported canonical integer linear equations and selected
word-problem modeling/calculation, not arbitrary algebra, fractions, geometry,
or distributive-property diagnosis. Applied recommendations use the latest
eligible applied-check result only, not a longitudinal applied mastery claim.
Actual learning outcomes, accessibility with real learners, and instructional
quality require independent human review and a separately approved pilot.
