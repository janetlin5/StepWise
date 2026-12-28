import { createClient } from "@supabase/supabase-js";
import { deploymentMode, serverSupabaseConfig } from "./deploymentIsolation";

export type UsageEventType =
  | "ai_message"
  | "upload_analysis"
  | "practice_generation";

export function getBearerToken(request: Request) {
  const header = request.headers.get("authorization");

  if (!header || header.length > 8192) return null;
  return /^Bearer ([^\s,]+)$/i.exec(header)?.[1] ?? null;
}

export async function getAuthenticatedUser(accessToken: string | null) {
  if (!accessToken) return null;

  // Use the verified user token and public key for both checks; never make
  // the session check as service_role or trust a locally decoded JWT.
  const {url,anonKey}=serverSupabaseConfig(deploymentMode(process.env),process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,process.env.SUPABASE_SERVICE_ROLE_KEY);
  const supabase=createClient(url,anonKey,{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{headers:{Authorization:`Bearer ${accessToken}`}}
  });
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(accessToken);

  if (error || !user || user.is_anonymous) return null;
  const {data:active,error:sessionError}=await supabase.rpc('stepwise_session_active');
  if (sessionError || active!==true) return null;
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


// Admission is a fresh JWT-bound database decision. Never trust user metadata,
// browser-supplied age, or a service-role lookup in place of the live session.
export async function getTutorEligibility(accessToken: string | null): Promise<boolean> {
  if (!accessToken) return false;
  try {
    const {url,anonKey}=serverSupabaseConfig(deploymentMode(process.env),process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,process.env.SUPABASE_SERVICE_ROLE_KEY);
    const client=createClient(url,anonKey,{
      auth:{persistSession:false,autoRefreshToken:false},
      global:{headers:{Authorization:`Bearer ${accessToken}`}}
    });
    const {data,error}=await client.rpc('stepwise_tutor_eligible');
    return !error && data===true;
  } catch { return false; }
}
