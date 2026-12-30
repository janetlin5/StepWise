# Phase 3A.2 — turn intent and problem continuity 

Base: Phase 3A.1, commit 680d97fe0ced22ea358b690d8c4ce3e0ab3a02c0 on codex/schema-integrity-1a (PR #3). Push workflow 52807342848 and PR workflow 52807356424 both completed successfully before this candidate was published.

## Changes
- Shared deterministic turn classifier for client and server. Explicit modes win, current-turn explanation and confusion take precedence over weak answer and practice cues. Do not infer grading from message length or an equals sign embedded in prose.
- The server reconstructs semantic signals; client flags cannot choose a grading/practice path or claim completion. Completion state requires verified grading.
- Worksheet navigation resolves only on the server, with unique explicit labels and exact active-question matching. Unresolved requests return clarification without a provider call. A successful answer returns the worksheet pin separately from a generated-practice problem.
- Existing authentication, approved-account eligibility, privacy screening, deployment isolation, atomic usage and moderation remain in place. No added provider calls for classification.

## Verification
Reverified local regression: 142/142 passed; zero failures. Local targeted TypeScript check includes API and browser page plus dependencies fetched from the exact base commit. Offline test suites use mock provider and database; no hosted database migration, production change, real student data, paid operation, merge, or manual deployment. Full repository CI and live authenticated UX still required separately. Existing academic topic guard remains unchanged; natural-language arithmetic without recognized academic context can be redirected before turn routing. The classifier is intentionally conservative; broader intent coverage can be added using regression fixtures rather than loosening the policy.
