import { createClient } from "@supabase/supabase-js";
import { publicSupabaseConfig, type DeploymentMode } from "./deploymentIsolation";

// Next.js embeds only the non-secret deployment mode and public variables.
const { url, anonKey } = publicSupabaseConfig(
  process.env.NEXT_PUBLIC_STEPWISE_DEPLOYMENT as DeploymentMode,
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);
export const supabase = createClient(url, anonKey);
