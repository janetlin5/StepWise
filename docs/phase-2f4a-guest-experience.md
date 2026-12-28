# Phase 2F.4A — zero-token guest practice

## Scope and design

- Public `/try` is a static page with a client-only, fixed-choice practice component. It imports reviewed lesson data and the existing static brand mark; there is no model, API, authentication, storage, upload, user identifier, telemetry, or free-text input in the practice interaction. Choices live in React component memory and reset on reload, leaving the page, switching lessons, or explicitly restarting.
- Four authored math lessons demonstrate guided steps, optional hints, retry feedback, verification and a completion summary. This is clearly labeled as prepared content, not live generated answers. It is not a curriculum or a substitute for supervised tutoring.
- All landing-page demo links point to `/try`. The previous `/demo` workspace remains available for signed-in accounts (including existing saved conversation links). While auth is unresolved or failed, it renders a restricted screen; a guest or Supabase anonymous account sees a link to sample practice. The workspace is keyed by account identity, and request authorization refuses a changed or anonymous account. Legacy anonymous transcript data is removed when the old workspace is visited, never read or transferred to an account.
- The existing server-side live-session, student eligibility, budget, atomic usage, moderation and deployment protections remain the actual authorization boundary. No changes to those RPCs, API routes, staging data, signup rules, or dispatch switches. No provider credentials or paid infrastructure added.
- No student data is deliberately captured by the new demo. Ordinary delivery infrastructure may still process IP addresses, request/device metadata, existing cookies and access logs. No claim of zero platform logging or legal compliance is made.

## Verification and release criteria

- `tests/guest-experience.test.mjs`: every authored lesson's correct path, wrong choices, hints, malformed action rejection, no skipped steps, completion, reset, static render and import boundary; tests reject guest, anonymous and switched account authorization, ensure landing link routing and absence of legacy transcript restoration.
- Existing CI must pass including both model admission guards, authentication and database regression. Preview must be ready for the exact reviewed commit, and production remains untouched.
- Before student release, test the protected preview in a real browser: navigation from all guest CTAs, direct /try, direct /demo signed out, hints/wrong answers/correct answers/reset across all lessons, keyboard/screen reader/mobile behavior; check network and storage during practice (no practice submissions, Supabase calls or OpenAI requests), and verify sign-in is deliberate. No paid AI calls. The preview protection is not disabled.
- A real under-13 AI experience, live guest trial, eligibility evidence, public signup restriction, guardian authorization, and any legal/provider review remain separate release gates. Neither public pilot enrollment nor live AI is enabled by this phase.
