# Staging password recovery (operator and existing accounts)

The dashboard reset email previously redirected to localhost. Use the verified protected PR #3 branch alias; do not redirect to production or relax Vercel authentication. The application intentionally accepts only this exact HTTPS origin in preview mode. No new signup, student enrollment, operator grant, AI enablement, database migration, or paid service is included.

## Hosted configuration — owner action after preview is READY

In **StepWise-Staging** (qupjydslpcwzxherpvbf), Authentication > URL Configuration:
- Site URL: https://stepwise-git-codex-schema-integrity-1a-janet-s-projects1.vercel.app
- Add exact redirect URL: https://stepwise-git-codex-schema-integrity-1a-janet-s-projects1.vercel.app/auth/recovery
- Inspect existing allowlist entries; do not remove other legitimate staging entries without review. No production URLs or wildcards are needed for this recovery route.

In Authentication > Email Templates > Reset password, use the following subject and HTML. Save only the staging recovery template. Record prior configuration privately for rollback.

Subject: StepWise Staging password recovery code

```html
<h2>Reset your StepWise Staging password</h2>
<p>Use this one-time code to recover your existing account:</p>
<p><strong>{{ .Token }}</strong></p>
<p>Open <a href="https://stepwise-git-codex-schema-integrity-1a-janet-s-projects1.vercel.app/auth/recovery">StepWise Staging password recovery</a> and enter your account email and code. If you have an authenticator, keep it available.</p>
<p>Never share this code or your password. If you didn't request a reset, ignore this email.</p>
```

Do not include ConfirmationURL, token hash, redirect parameter, or any code in the link. This avoids link-scanner consumption or token leakage through URLs and Vercel's access gate. Check Email provider OTP expiry (recommend 600 seconds for staging, recognizing this also affects other email OTP flows), six digit OTP length, and provider-enforced Auth rate limits. Do not increase built-in email quotas or enable paid SMTP; the free built-in email service has delivery limits, and pilot mail delivery is a separate readiness gate.

## Design and assurance

- Supabase Auth issues and verifies recovery codes (type recovery); provider enforces single-use/expiry and rate limits. Page gives uniform request messages, client cooldown and attempt cap, which are UX controls, not a security boundary.
- Recovery uses a separate in-memory SDK client, no URL session detection, no persistent session, no service key, exact staging Auth origin and operation allowlist. User must initiate verification. Remote identity and factor list checked before password mutation; one verified TOTP must be challenged to AAL2 when present. Pending/unsupported/multiple factors are blocked and never unenrolled. Dedicated operator registry and live AAL2 authorization remain unchanged.
- Password must match confirmation, at least 15 Unicode code points and at most 72 UTF-8 bytes (avoid bcrypt truncation). Five-minute UI recovery window, not a substitute for provider expiry. After attempted update, global sign-out is requested; successful SDK result alone is insufficient. The transport must actually acknowledge global logout. Already issued JWTs may remain valid to expiry; existing sensitive server paths use live-session enforcement. Uncertain update or signout is never reported as success.
- No application recovery credential logging. No new external telemetry; inspect sanitized provider Auth activity and session state separately.
- Local mocked regressions and pinned SDK tests are not live evidence. Before pilot: prove correct new password works, old fails, code replay fails, previous refresh/session invalidation, MFA still required, no signup/privilege grant, delivery/rate limits, and protected Vercel isolation using a disposable staging fixture (or owner-controlled operator test for successful recovery). Avoid real student data, secrets in screenshots, or repeated email sends. Verify MFA recovery cannot bypass the operator's live authorization boundary. Validate provider enforcement independently of UI, including direct Auth API behavior; application controls cannot enforce custom provider-wide security policies against direct API calls. Keep enrollment and paid AI disabled until separately approved.
- Rollback: restore saved staging Site URL, exact redirect list and recovery template; revert application commit if needed. Never change production.
