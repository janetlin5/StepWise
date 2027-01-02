import { createClient } from "@supabase/supabase-js";
import { publicSupabaseConfig, STAGING_REF } from "./deploymentIsolation";
import { recoveryEnabled, RECOVERY_PATH } from "./passwordRecovery";

export function createRecoveryClient(location: Pick<Location, "origin" | "pathname" | "search" | "hash">) {
  if (!recoveryEnabled(process.env.NEXT_PUBLIC_STEPWISE_DEPLOYMENT, location.origin) ||
      location.pathname !== RECOVERY_PATH || location.search || location.hash)
    throw new Error("Recovery is unavailable on this address.");
  const { url, anonKey } = publicSupabaseConfig("preview",
    process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const origin = "https://" + STAGING_REF + ".supabase.co";
  // Restrict the ephemeral SDK to the exact staging Auth operations.
  let globalLogoutAcknowledged = false;
  const scopedFetch: typeof fetch = async (input, init) => {
    const target = new URL(input instanceof Request ? input.url : input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const allowed = (method === "POST" && ["/auth/v1/recover", "/auth/v1/verify", "/auth/v1/logout"].includes(target.pathname)) ||
      (["GET", "PUT"].includes(method) && target.pathname === "/auth/v1/user") ||
      (method === "POST" && /^\/auth\/v1\/factors\/[0-9a-f-]{36}\/(challenge|verify)$/i.test(target.pathname));
    if (target.origin !== origin || target.username || target.password || !allowed)
      throw new Error("Recovery request blocked.");
    const timeout = AbortSignal.timeout(15_000);
    const original = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const response = await fetch(input, { ...init, redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
      signal: original ? AbortSignal.any([original, timeout]) : timeout });
    // SDK signOut can report success even when no request happened or 401/403/404
    // was returned. Only an actual successful global logout counts as an ACK.
    if (target.pathname === "/auth/v1/logout" && target.searchParams.get("scope") === "global")
      globalLogoutAcknowledged = response.ok;
    return response;
  };
  const client = createClient(url, anonKey, {
    global: { fetch: scopedFetch },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
      storageKey: "stepwise-recovery-only", flowType: "implicit", debug: false },
  });
  return { auth: client.auth, globalLogoutAcknowledged: () => globalLogoutAcknowledged };
}
