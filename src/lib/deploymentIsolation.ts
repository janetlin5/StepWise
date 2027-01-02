// Shared build, browser and server isolation; never include key values in errors.
export const STAGING_REF = "qupjydslpcwzxherpvbf";
export const PRODUCTION_REF = "bxtubgadqbairjkainja";
export type DeploymentMode = "preview" | "production" | "local";

export function deploymentMode(env: Record<string, string | undefined>): DeploymentMode {
  if (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "production") return env.VERCEL_ENV;
  if (env.VERCEL_ENV === "development" || (!env.VERCEL_ENV && env.VERCEL !== "1")) return "local";
  throw new Error("StepWise deployment environment is not recognized.");
}

function fail(): never {
  throw new Error("StepWise Supabase environment isolation check failed.");
}

// Claims check is a configuration guard, not JWT authentication.
// Supabase validates the actual signature on each API request.
function matchesLegacyKey(key: string, ref: string, role: "anon" | "service_role"): boolean {
  try {
    const parts = key.split(".");
    if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return false;
    const claims = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return claims.iss === "supabase" && claims.ref === ref && claims.role === role;
  } catch { return false; }
}

export function publicSupabaseConfig(mode: DeploymentMode, url?: string, anonKey?: string) {
  if (!url || !anonKey || !["preview", "production", "local"].includes(mode)) fail();
  let parsed: URL;
  try { parsed = new URL(url); } catch { return fail(); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") fail();
  const ref = mode === "preview" ? STAGING_REF : mode === "production" ? PRODUCTION_REF : null;
  if (ref) {
    if (parsed.origin !== `https://${ref}.supabase.co`) fail();
    // Preview deliberately requires project-bound legacy JWT keys.
    // Opaque keys require a future independent pinning strategy.
    if (mode === "preview" && !matchesLegacyKey(anonKey, ref, "anon")) fail();
    if (mode === "production" && !anonKey.startsWith("sb_publishable_") && !matchesLegacyKey(anonKey, ref, "anon")) fail();
  } else {
    const localhost = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !(localhost && parsed.protocol === "http:")) fail();
  }
  if (anonKey.startsWith("sb_secret_")) fail();
  if (anonKey.split(".").length === 3) {
    try {
      const p = JSON.parse(atob(anonKey.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (p.role !== "anon") fail();
    } catch { return fail(); }
  }
  return { url: parsed.origin, anonKey };
}

export function serverSupabaseConfig(mode: DeploymentMode, url?: string, anonKey?: string, serviceRoleKey?: string) {
  const config = publicSupabaseConfig(mode, url, anonKey);
  if (mode === "preview" && (!serviceRoleKey || !matchesLegacyKey(serviceRoleKey, STAGING_REF, "service_role"))) fail();
  if (mode === "production" && serviceRoleKey && !serviceRoleKey.startsWith("sb_secret_") && !matchesLegacyKey(serviceRoleKey, PRODUCTION_REF, "service_role")) fail();
  return { ...config, serviceRoleKey };
}

// Candidate release is intentionally closed in every hosted environment.
// Reopening production requires reviewed server-enforced age eligibility and
// explicit launch approval. No environment-variable bypass is provided.
export function paidAiAllowed(env: Record<string, string | undefined>): boolean {
  return deploymentMode(env) === "local";
}
