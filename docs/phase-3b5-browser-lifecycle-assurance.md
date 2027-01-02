# Phase 3B.5 — browser and authentication lifecycle assurance

Scope: draft PR #3, staging-only preview, existing accounts only. No migrations,
production deployment, paid AI invocation, enrollment, or credential changes.

## Controls
- The account-keyed private tutor mounts only for a verified-in-UI account
  session. Authentication refresh no longer reopens the URL-based conversation
  or reloads the learning profile. SDK callbacks schedule dependent reads after
  the auth callback returns.
- Account ownership plus separate monotonic history/conversation read fences
  prevent stale results, errors and loading indicators from overwriting newer
  reads or affecting an unmounted workspace. New conversation invalidates any
  pending resume. The composer is gated during resume.
- Conversation transitions clear transient image buffers, pending retry actions,
  independent checks, draft input and thread-bound mastery counters. Account
  usage and learning profile are deliberately preserved.
- Derived practice selection and checkpoint state replace synchronous state
  changes in effects. The review prompt is imported only once, without
  overwriting a draft.
- CI now runs lint and a synthetic Chromium suite after existing application
  and dependency tests. The fixture starts a local production-mode Next build
  with fake staging-bound keys and no actual provider credentials. Browser
  requests are intercepted; unknown API and external destinations fail the test.
  No email, database, paid AI, or real accounts are used.

## Verification boundaries
The browser suite checks mobile guest practice, cross-tab PKCE transfer,
single-use replay rejection, simulated password update and global logout,
token refresh draft preservation, logout, and account isolation. The fixtures
exercise the real browser UI and bundled SDK, not the hosted service's
security enforcement. Database and API regression tests remain separate.
A real delivered recovery link and real account password reset/MFA remain
manual staging-only checks after the email rate limit clears. Browser CI must
pass before claiming browser verification. Local Chromium is not installed in
the execution container; a successful local build does not satisfy this gate.
