import { createClient } from "@supabase/supabase-js";
import { deploymentMode, serverSupabaseConfig } from "./deploymentIsolation";

export type UsageEventType =
  | "ai_message"
  | "upload_analysis"
  | "practice_generation";

export function getBearerToken(request: Request) {
  const header = request.headers.get("authorization");

  if (!header?.toLowerCase().startsWith("bearer ")) return null;

  return header.slice("bearer ".length).trim();
}

export async function getAuthenticatedUser(accessToken: string | null) {
  if (!accessToken) return null;

  const supabase = createSupabaseServerClient(accessToken);
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(accessToken);

  if (error || !user) return null;

  return user;
}

export function createSupabaseServerClient(accessToken: string | null) {
  const { url: supabaseUrl, anonKey, serviceRoleKey } = serverSupabaseConfig(
    deploymentMode(process.env),
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  const supabaseKey = serviceRoleKey || anonKey;
  const shouldUseUserTokenForRls = Boolean(accessToken && !serviceRoleKey);

  if (!supabaseUrl || !supabaseKey) {
    throw new Error("Supabase environment variables are not configured.");
  }

  return createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: shouldUseUserTokenForRls
      ? {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      : undefined,
  });
}

