# Phase 3C.1 — adaptive practice and explanatory feedback

Scope: protected staging draft PR; no production change, new packages, storage,
analytics, enrollment, database changes, credentials, or AI calls. Start with
guest practice so both new users and invited students can explore the teaching
experience while real account recovery and pilot approvals remain pending.

## Learning design

- The existing four guided examples have ten steps, each with a distinct
  explanatory response for every incorrect choice (20 in total). Feedback
  explains the mathematical reason, not a diagnosis of the student. A
  repeated click does not create a new result.
- Two student-controlled hint levels: a conceptual cue, then a more concrete
  hint. Both are optional, reversible, and scoped to the step. Advancing
  resets hint and choice state. A hint or corrected guided step is not evidence
  of unaided mastery.
- A first fresh multiple-choice response determines the optional next practice:
  an incorrect response leads to a different near-transfer item; a correct
  response leads to a different contextual application. Four of each kind,
  eight new questions, one first response per attempt. The original fresh
  question retains its existing locked response. The learner may stop, change
  topics, or reset that topic. No proficiency label, points, or inferred
  ability is assigned. Guided performance and hint use do not influence this
  branching rule; using appropriate help should not penalize a student.
- Topic switches retain the selected topic's in-memory progress, not data
  beyond the page. Reset clears only the selected topic. Heading focus moves
  to the current step, feedback, or optional next question. The progress marker
  describes activity, not achievement.

The authored content is deterministic, bounded, and publicly visible. The
client contains both questions and keys; these activities are instructional
practice, not a secure assessment. No guest mastery evidence is imported to
the authenticated learning profile, and the real account tutor remains
unchanged. No new live AI or data collection mechanism is enabled.

## Acceptance and independent review

Run all application tests, lint, type checking, and the existing database
regression. The extended synthetic Chromium test exercises targeted feedback,
both hint levels, reinforcement and applied branches, topic switching,
feedback focus, reset, mobile width and absence of guest-auth/API requests.
Short-term correct responses only demonstrate the UI flow; controlled
human-reviewed pilot data (including delayed transfer and usability feedback)
is still required before making claims about learning effectiveness. Content
has been mathematically checked but is not a validated curriculum or
age-appropriate assessment instrument; qualified independent review remains
required before use in a real pilot.
