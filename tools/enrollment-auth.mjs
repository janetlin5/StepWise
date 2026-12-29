// Operator-side staging-only verification. Never import into the public app.
// This verifies the actual token with Supabase Auth (not just decoded claims).
// Does not create accounts, exchange credentials, issue invitations or access SQL.
const origin = "https://qupjydslpcwzxherpvbf.supabase.co";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const deny = () => { throw new Error("Enrollment session verification denied"); };
function decodeClaims(token) {
  if (typeof token !== "string" || token.length > 16384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) deny();
  try { return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")); }
  catch { return deny(); }
}
/** Verify via fixed Auth origin; only minimal claims leave this boundary.
 * A verified token alone does not grant database privileges. The owner-only
 * SQL operator_session_current checks active session and operator registry.
 */
export async function verifiedEnrollmentClaims({ token, publishableKey, operator = true, fetchAuth = globalThis.fetch, clock = Date.now }) {
  const c = decodeClaims(token);
  const now = Math.floor(clock() / 1000);
  if (!c || c.iss !== origin + "/auth/v1" || c.aud !== "authenticated" ||
      c.role !== "authenticated" || c.is_anonymous !== false ||
      !uuid.test(c.sub ?? "") || !uuid.test(c.session_id ?? "") ||
      !Number.isSafeInteger(c.exp) || c.exp <= now ||
      !Number.isSafeInteger(c.iat) || c.iat > now || c.iat > c.exp ||
      (c.nbf !== undefined && (!Number.isSafeInteger(c.nbf) || c.nbf > now)) ||
      !["aal1","aal2"].includes(c.aal)) deny();
  // Require fresh TOTP, not user metadata, refreshed iat or recovery.
  if (operator && (c.aal !== "aal2" || !Array.isArray(c.amr) ||
      !c.amr.some(x => x?.method === "totp" && Number.isSafeInteger(x.timestamp) &&
        x.timestamp <= now && now - x.timestamp <= 300))) deny();
  if (typeof publishableKey !== "string" || !publishableKey.startsWith("sb_publishable_")) deny();
  let user;
  try {
    const response = await fetchAuth(origin + "/auth/v1/user", {
      method: "GET", redirect: "error", cache: "no-store",
      headers: { apikey: publishableKey, Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return deny();
    user = await response.json();
  } catch { return deny(); }
  if (user?.id !== c.sub || user.is_anonymous !== false || c.exp <= Math.floor(clock()/1000)) deny();
  // Never return email, user metadata, MFA seed, or the token itself.
  return Object.freeze({ sub:c.sub, session_id:c.session_id, aal:c.aal });
}
