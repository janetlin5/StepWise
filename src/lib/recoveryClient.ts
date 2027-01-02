import { createClient } from "@supabase/supabase-js";
import { publicSupabaseConfig, STAGING_REF } from "./deploymentIsolation";
import { recoveryEnabled, RECOVERY_PATH } from "./passwordRecovery";

const VERIFIER_STORAGE = "stepwise-recovery-pkce-v2";
const VERIFIER_WINDOW_MS = 10 * 60_000;
const RECOVERY_LOCK = "stepwise-recovery-pkce-transfer-v2";
type SharedStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// The pinned SDK JSON-encodes its legacy verifier with a /recovery marker.
function isVerifier(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try { const parsed = JSON.parse(value); return typeof parsed === "string" && /^[A-Za-z0-9._~-]{43,128}\/recovery$/.test(parsed); }
  catch { return false; }
}

// Only a verifier can cross tabs, and only via this explicit, single-use transfer.
// All other SDK storage stays isolated in memory. Call publish/claim under the
// origin-wide Web Lock; no unlocked fallback on unsupported browsers.
export function recoveryStorage(shared: SharedStorage, key: string) {
  const memory = new Map<string, string>();
  const verifierKey = key + "-code-verifier";
  const storage = {
    getItem: (name: string) => memory.get(name) ?? null,
    setItem: (name: string, value: string) => { memory.set(name, value); },
    removeItem: (name: string) => { memory.delete(name); },
  };
  function pending() {
    try {
      const item = JSON.parse(shared.getItem(VERIFIER_STORAGE) ?? "null");
      if (item && Number.isFinite(item.expiresAt) && item.expiresAt > Date.now() &&
          item.expiresAt <= Date.now() + VERIFIER_WINDOW_MS && isVerifier(item.value)) return item.value as string;
    } catch { /* corrupted or unavailable storage */ }
    shared.removeItem(VERIFIER_STORAGE);
    return null;
  }
  function publishVerifier() {
    const value = memory.get(verifierKey);
    if (!isVerifier(value)) throw new Error("Recovery verifier unavailable.");
    shared.setItem(VERIFIER_STORAGE, JSON.stringify({ value, expiresAt: Date.now() + VERIFIER_WINDOW_MS }));
    memory.delete(verifierKey);
  }
  function claimVerifier() {
    const value = pending();
    if (!value) throw new Error("Recovery verifier unavailable.");
    shared.removeItem(VERIFIER_STORAGE);
    memory.set(verifierKey, value);
  }
  return { storage, pending, publishVerifier, claimVerifier, clearMemory: () => memory.clear() };
}

export async function withRecoveryLock<T>(task: () => Promise<T>, locks: Pick<LockManager, "request"> = navigator.locks): Promise<T> {
  if (!locks?.request) throw new Error("Secure browser recovery is unavailable.");
  return locks.request(RECOVERY_LOCK, { mode: "exclusive" }, task);
}

export function createRecoveryClient(location: Pick<Location, "origin" | "pathname" | "search" | "hash">,
  shared: SharedStorage = window.localStorage) {
  if (!recoveryEnabled(process.env.NEXT_PUBLIC_STEPWISE_DEPLOYMENT, location.origin) ||
      location.pathname !== RECOVERY_PATH || location.search || location.hash)
    throw new Error("Recovery is unavailable on this address.");
  if (!globalThis.crypto?.subtle || !globalThis.crypto.randomUUID) throw new Error("Secure recovery is unavailable.");
  const storageKey = "stepwise-recovery-" + crypto.randomUUID();
  const isolated = recoveryStorage(shared, storageKey);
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
  return { auth: client.auth, pendingVerifier: isolated.pending, publishVerifier: isolated.publishVerifier, claimVerifier: isolated.claimVerifier,
    dispose: async () => { try { await client.auth.dispose(); } finally { isolated.clearMemory(); } },
    globalLogoutAcknowledged: () => globalLogoutAcknowledged };
}
