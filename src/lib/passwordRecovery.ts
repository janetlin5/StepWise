import type { SupabaseClient } from "@supabase/supabase-js";

// Only the verified, protected PR #3 branch alias is a recovery origin.
// Production and local development are intentionally disabled for this phase.
export const RECOVERY_ORIGIN = "https://stepwise-git-codex-schema-integrity-1a-janet-s-projects1.vercel.app";
export const RECOVERY_PATH = "/auth/recovery";
export const RECOVERY_URL = RECOVERY_ORIGIN + RECOVERY_PATH;
export const REQUEST_MESSAGE = "If an eligible account exists, a recovery link may arrive by email. Check your inbox and spam folder, or contact your pilot organizer if it does not arrive.";
export const RECOVERY_ERROR = "Recovery could not be verified. Request a new link and open it in the same browser within ten minutes.";
const SESSION_WINDOW_MS = 5 * 60 * 1000;
type Auth = SupabaseClient["auth"];

export function recoveryEnabled(mode: unknown, origin: string) {
  return mode === "preview" && origin === RECOVERY_ORIGIN;
}
export function validRecoveryEmail(email: string) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
export function validRecoveryCode(code: string) { return /^\d{6}$/.test(code); }
export function validRecoveryPassword(password: string, confirmation: string) {
  return password === confirmation && Array.from(password).length >= 15 &&
    new TextEncoder().encode(password).length <= 72 && !password.includes("\0");
}

// No email-dependent error messages, raw provider errors, or app logs.
// Real email and verification throttling is enforced by Supabase Auth.
export async function requestRecovery(auth: Auth, email: string, onAccepted?: () => void) {
  if (!validRecoveryEmail(email)) return REQUEST_MESSAGE;
  try { const result = await auth.resetPasswordForEmail(email, { redirectTo: RECOVERY_URL }); if (!result.error) onAccepted?.(); }
  catch { /* user-independent response */ }
  return REQUEST_MESSAGE;
}

export type RecoverySession = Readonly<{ userId: string; factorId: string | null; expiresAt: number }>;
function deny(): never { throw new Error(RECOVERY_ERROR); }

async function accountBoundary(auth: Auth, expectedId: string) {
  const { data, error } = await auth.getUser();
  if (error || !data.user || data.user.id !== expectedId || data.user.is_anonymous !== false) deny();
  const factors = await auth.mfa.listFactors();
  if (factors.error || !Array.isArray(factors.data?.all)) deny();
  const all = factors.data.all;
  // Preserve all factors, including pending or unsupported ones. Only a
  // single verified TOTP is supported in this closed pilot.
  if (all.length > 1 || all.some(f => f.factor_type !== "totp" || f.status !== "verified" || !f.id)) deny();
  return all[0]?.id ?? null;
}

export function recoveryCallback(location: Pick<Location, "origin" | "pathname" | "search" | "hash">): string | null {
  if (location.origin !== RECOVERY_ORIGIN || location.pathname !== RECOVERY_PATH || location.hash) return null;
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  return [...params.keys()].length === 1 && code && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code) ? code : null;
}

export async function beginRecovery(auth: Auth, code: string): Promise<RecoverySession> {
  if (!recoveryCallback({ origin: RECOVERY_ORIGIN, pathname: RECOVERY_PATH, search: "?code=" + encodeURIComponent(code), hash: "" })) deny();
  try {
    const { data, error } = await auth.exchangeCodeForSession(code);
    if (error || !("redirectType" in data) || data.redirectType !== "recovery" || !data.session || !data.user?.id || data.user.is_anonymous !== false ||
        data.session.user.id !== data.user.id) deny();
    const userId = data.user.id;
    return Object.freeze({ userId, factorId: await accountBoundary(auth, userId),
      expiresAt: Date.now() + SESSION_WINDOW_MS });
  } catch {
    // A failed response can still have established a session. Best-effort
    // local logout; caller discards the private client on failure.
    try { await auth.signOut({ scope: "local" }); } catch { /* no credential logging */ }
    deny();
  }
}

export type RecoveryResult = "complete" | "verification-failed" | "change-uncertain" | "revocation-uncertain";
export async function completeRecovery(auth: Auth, session: RecoverySession, password: string,
  confirmation: string, totp: string, globalLogoutAcknowledged: () => boolean): Promise<RecoveryResult> {
  if (!validRecoveryPassword(password, confirmation) || Date.now() >= session.expiresAt)
    return "verification-failed";
  try {
    if (await accountBoundary(auth, session.userId) !== session.factorId) return "verification-failed";
    if (session.factorId) {
      if (!validRecoveryCode(totp)) return "verification-failed";
      const challenge = await auth.mfa.challengeAndVerify({ factorId: session.factorId, code: totp });
      if (challenge.error || !challenge.data?.access_token) return "verification-failed";
      const assurance = await auth.mfa.getAuthenticatorAssuranceLevel(challenge.data.access_token);
      if (assurance.error || assurance.data?.currentLevel !== "aal2" || assurance.data.nextLevel !== "aal2")
        return "verification-failed";
      if (await accountBoundary(auth, session.userId) !== session.factorId) return "verification-failed";
    }
    if (Date.now() >= session.expiresAt) return "verification-failed";
  } catch { return "verification-failed"; }

  // A transport error can occur after the password changed. Attempt global
  // logout even on an uncertain update. Never report success on ambiguity.
  let changed = false;
  try {
    const result = await auth.updateUser({ password });
    changed = !result.error && result.data.user?.id === session.userId;
  } catch { /* uncertain */ }
  let revoked = false;
  try { revoked = !(await auth.signOut({ scope: "global" })).error && globalLogoutAcknowledged(); }
  catch { /* uncertain */ }
  if (!revoked) return "revocation-uncertain";
  return changed ? "complete" : "change-uncertain";
}
