import { createClient } from "@supabase/supabase-js";
import { publicSupabaseConfig, STAGING_REF } from "./deploymentIsolation";
import { recoveryEnabled, RECOVERY_PATH } from "./passwordRecovery";

const VERIFIER_STORAGE = "stepwise-recovery-pkce-v1";
const VERIFIER_WINDOW_MS = 10 * 60_000;

// Only the single pending recovery verifier can survive same-tab navigation.
// The SDK's session, refresh token, user and per-flow slots stay in memory.
// A random SDK storage key also isolates its BroadcastChannel from other tabs.
export function recoveryStorage(tab: Pick<Storage, "getItem" | "setItem" | "removeItem">, key: string) {
  const memory = new Map<string, string>();
  const clearVerifier = () => tab.removeItem(VERIFIER_STORAGE);
  const storage = {
    getItem(name: string) {
      if (name !== key + "-code-verifier") return memory.get(name) ?? null;
      try {
        const item = JSON.parse(tab.getItem(VERIFIER_STORAGE) ?? "null");
        if (item && Number.isFinite(item.expiresAt) && item.expiresAt > Date.now() &&
          item.expiresAt <= Date.now() + VERIFIER_WINDOW_MS && typeof item.value === "string") return item.value;
      } catch { /* corrupted or unavailable storage */ }
      clearVerifier();
      return null;
    },
    setItem(name: string, value: string) {
      if (name === key + "-code-verifier") tab.setItem(VERIFIER_STORAGE, JSON.stringify({ value, expiresAt: Date.now() + VERIFIER_WINDOW_MS }));
      else memory.set(name, value);
    },
    removeItem(name: string) {
      if (name === key + "-code-verifier") clearVerifier();
      else memory.delete(name);
    },
  };
  return { storage, clearVerifier, clearMemory: () => memory.clear() };
}

export function createRecoveryClient(location: Pick<Location, "origin" | "pathname" | "search" | "hash">,
  tab: Pick<Storage, "getItem" | "setItem" | "removeItem"> = window.sessionStorage) {
  if (!recoveryEnabled(process.env.NEXT_PUBLIC_STEPWISE_DEPLOYMENT, location.origin) ||
      location.pathname !== RECOVERY_PATH || location.search || location.hash)
    throw new Error("Recovery is unavailable on this address.");
  if (!globalThis.crypto?.subtle || !globalThis.crypto.randomUUID) throw new Error("Secure recovery is unavailable.");
  const storageKey = "stepwise-recovery-" + crypto.randomUUID();
  const isolated = recoveryStorage(tab, storageKey);
  const { url, anonKey } = publicSupabaseConfig("preview",
    process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const origin = "https://" + STAGING_REF + ".supabase.co";
  // Restrict the ephemeral SDK to the exact staging Auth operations.
  let globalLogoutAcknowledged = false;
  const scopedFetch: typeof fetch = async (input, init) => {
    const target = new URL(input instanceof Request ? input.url : input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const allowed = (method === "POST" && ["/auth/v1/recover", "/auth/v1/logout"].includes(target.pathname)) ||
      (["GET", "PUT"].includes(method) && target.pathname === "/auth/v1/user") ||
      (method === "POST" && target.pathname === "/auth/v1/token" && target.search === "?grant_type=pkce") ||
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
    auth: { persistSession: true, storage: isolated.storage, autoRefreshToken: false, detectSessionInUrl: false,
      storageKey, flowType: "pkce", debug: false },
  });
  return { auth: client.auth, clearVerifier: isolated.clearVerifier,
    dispose: async () => { try { await client.auth.dispose(); } finally { isolated.clearMemory(); } },
    globalLogoutAcknowledged: () => globalLogoutAcknowledged };
}
