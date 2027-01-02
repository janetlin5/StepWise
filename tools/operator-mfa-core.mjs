// Local-only MFA setup; no review authorization, database access, or signup.
import { verifiedEnrollmentClaims } from "./enrollment-auth.mjs";

export const STAGING_ORIGIN = "https://qupjydslpcwzxherpvbf.supabase.co";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class OperatorMfaError extends Error {}
const deny = (message) => { throw new OperatorMfaError(message); };
export function validatePublishableKey(key) {
  if (typeof key !== "string" || !/^sb_publishable_[A-Za-z0-9_-]{12,180}$/.test(key))
    deny("A staging publishable key is required; never use a secret or service-role key.");
  return key;
}

// Restrict even SDK requests to the exact trusted Auth origin. No redirects,
// persisted sessions, data API, external network destination, or admin endpoints.
export function stagingAuthFetch(fetchImpl = globalThis.fetch) {
  return async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== STAGING_ORIGIN || url.username || url.password ||
        (!["/auth/v1/token", "/auth/v1/user", "/auth/v1/factors", "/auth/v1/logout"].includes(url.pathname) &&
         !/^\/auth\/v1\/factors\/[0-9a-f-]{36}\/(challenge|verify)$/i.test(url.pathname)))
      deny("Non-staging or administrative Auth request blocked.");
    const timeout = AbortSignal.timeout(10000);
    const original = init.signal ?? (input instanceof Request ? input.signal : undefined);
    return fetchImpl(input, { ...init, redirect: "error", cache: "no-store",
      signal: original ? AbortSignal.any([original, timeout]) : timeout });
  };
}
const ok = (result, message) => {
  if (!result || result.error || !result.data) deny(message);
  return result.data;
};

/** MFA enrollment or fresh re-challenge for one pre-created dedicated account.
 * Caller supplies a pinned, ephemeral Auth client; there are no privileged
 * credentials or operator registry mutations. Prompts are local and injectable
 * only for tests. A half-completed factor is never auto-removed or replaced.
 */
export async function runOperatorMfa({
  auth, publishableKey, expectedUserId, email, password, readCode,
  confirmEnroll, showEnrollmentSecret, verifyClaims = verifiedEnrollmentClaims
}) {
  validatePublishableKey(publishableKey);
  if (typeof expectedUserId !== "string" || !UUID.test(expectedUserId) ||
      typeof email !== "string" || email.length > 254 || !email.includes("@") ||
      typeof password !== "string" || !password || password.length > 1024)
    deny("Invalid account setup inputs.");
  let signedIn = false;
  let complete = false;
  let mode;
  try {
    const login = await auth.signInWithPassword({ email, password });
    // Try local logout even when a malformed response contains a session.
    signedIn = !!login?.data?.session;
    const session = ok(login, "Password sign-in failed. Check the dedicated account.");
    if (!session.session || session.user?.id !== expectedUserId ||
        session.session.user?.id !== expectedUserId ||
        session.user?.is_anonymous !== false)
      deny("Signed-in account does not match the expected staging account.");
    const initialToken = session.session.access_token;
    const initial = await verifyClaims({ token: initialToken, publishableKey, operator: false });
    if (initial.sub !== expectedUserId || initial.aal !== "aal1")
      deny("Expected a fresh password-only session.");
    // Same real token must not satisfy the stronger operator verifier.
    let acceptedAal1 = false;
    try {
      await verifyClaims({ token: initialToken, publishableKey, operator: true });
      acceptedAal1 = true;
    } catch { /* required denial */ }
    if (acceptedAal1) deny("Security check failed: password-only session accepted.");
    const factors = ok(await auth.mfa.listFactors(), "Unable to verify enrolled factors.");
    if (!Array.isArray(factors.all)) deny("Unexpected factor list.");
    // Reject ambiguous or unverified factors rather than create/replace one
    // automatically. The operator can resolve them in a reviewed separate step.
    const verified = factors.all.filter(f => f.factor_type === "totp" && f.status === "verified");
    if (factors.all.length !== verified.length || verified.length > 1)
      deny("Unexpected or pending MFA factors exist. Stop and review them before continuing.");
    let factorId;
    if (verified.length === 1) {
      mode = "challenge";
      factorId = verified[0].id;
    } else {
      mode = "enroll";
      if (!(await confirmEnroll())) deny("MFA enrollment canceled.");
      const enrolled = ok(await auth.mfa.enroll({ factorType: "totp",
        friendlyName: "StepWise Staging Operator", issuer: "StepWise Staging" }),
        "MFA enrollment failed.");
      factorId = enrolled.id;
      const secret = enrolled.totp?.secret;
      if (enrolled.type !== "totp" || !UUID.test(factorId ?? "") ||
          typeof secret !== "string" || !/^[A-Z2-7]{16,128}={0,6}$/i.test(secret))
        deny("Unexpected MFA enrollment response. Review pending factors.");
      await showEnrollmentSecret(secret);
    }
    if (!UUID.test(factorId ?? "")) deny("Invalid factor identity.");
    const code = await readCode();
    if (typeof code !== "string" || !/^\d{6}$/.test(code))
      deny("A six-digit authenticator code is required.");
    ok(await auth.mfa.challengeAndVerify({ factorId, code }),
      "MFA verification failed. No operator authorization was granted.");
    const next = ok(await auth.getSession(), "Unable to retrieve the verified session.");
    if (!next.session || next.session.user?.id !== expectedUserId)
      deny("MFA session account mismatch.");
    const claims = await verifyClaims({ token: next.session.access_token,
      publishableKey, operator: true });
    if (claims.sub !== expectedUserId || claims.aal !== "aal2")
      deny("Fresh verified AAL2 required.");
    const after = ok(await auth.mfa.listFactors(), "Unable to confirm verified factor.");
    if (!Array.isArray(after.all) || after.all.length !== 1 ||
        !after.all.some(f => f.id === factorId && f.factor_type === "totp" && f.status === "verified"))
      deny("Verified TOTP factor not confirmed.");
    complete = true;
  } finally {
    // No persistence; ask Auth to revoke the current session nevertheless.
    // An uncertain logout blocks a success report.
    if (signedIn) {
      let logout;
      try { logout = await auth.signOut({ scope: "local" }); }
      catch { deny("Session logout could not be confirmed. Stop and review staging sessions."); }
      if (!logout || logout.error)
        deny("Session logout could not be confirmed. Stop and review staging sessions.");
    }
  }
  if (!complete) deny("MFA verification incomplete.");
  return Object.freeze({ mode, passwordOnlyDenied: true, freshAal2: true,
    factorVerified: true, localLogout: true, operatorAuthorizationGranted: false });
}
