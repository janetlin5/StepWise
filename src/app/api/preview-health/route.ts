import { preflightRequest } from "@/lib/requestAdmission";
import { NextResponse } from "next/server";
import { deploymentMode, serverSupabaseConfig } from "@/lib/deploymentIsolation";
import { createSupabaseServerClient } from "@/lib/usageLimits";

export const dynamic = "force-dynamic";

// Preview-only, read-only and no AI calls. Returns no secrets or row data.
export async function GET(request: Request) {
  const admission = preflightRequest(request, "preview-health");
  if (admission) return admission;
  const response = (body: object, status: number) =>
    NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  try {
    if (deploymentMode(process.env) !== "preview") return response({ ok: false }, 404);
    const config = serverSupabaseConfig("preview", process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY);
    const settings = await fetch(config.url + "/auth/v1/settings", {
      headers: { apikey: config.anonKey }, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!settings.ok) return response({ ok: false }, 503);
    const server = createSupabaseServerClient(null);
    const { error } = await server.from("profiles").select("id", { head: true }).limit(1);
    if (error) return response({ ok: false }, 503);
    // Deliberately invalid action is rejected before locks, writes or provider use.
    // This verifies the real PostgREST RPC is installed and reachable by the server.
    const probe = await server.rpc("stepwise_transition_usage", {
      p_action: "health_probe", p_user_id: null, p_request_id: null,
      p_event_type: null, p_fingerprint: null,
    });
    if (probe.error?.code !== "22023") return response({ ok: false }, 503);
    const guestProbe = await server.rpc("stepwise_transition_anonymous_usage", {
      p_action:"health_probe",p_session_id:null,p_request_id:null,p_event_type:null,p_fingerprint:null,p_network_digest:null,p_network_day:null,
    });
    if (guestProbe.error?.code !== "22023") return response({ok:false},503);
    const dispatchProbe = await server.rpc("stepwise_authorize_ai_dispatch_v2", {
      p_action:"health_probe",p_actor_id:null,p_request_id:null,p_guest:null,p_event_type:null,p_fingerprint:null,
      p_ordinal:null,p_estimate:null,p_provider:null,p_model:null,p_policy_version:null,p_policy_sha256:null,p_execution_id:null,p_output_limit:null,
    });
    if(dispatchProbe.error?.code!=="22023") return response({ok:false},503);
    const receiptProbe = await server.rpc("stepwise_record_ai_call_v2",{p_action:"health_probe",p_actor_id:null,p_request_id:null,p_guest:null,p_event_type:null,p_fingerprint:null,p_ordinal:null,p_actual:null,p_input_tokens:null,p_cached_tokens:null,p_output_tokens:null,p_response_model:null,p_provider_response_id:null,p_execution_id:null,p_client_request_id:null,p_provider_request_id:null});
    if(receiptProbe.error?.code!=="22023") return response({ok:false},503);
    return response({ ok: true, environment: "preview", database: "staging", paidAi: "disabled" }, 200);
  } catch {
    return response({ ok: false }, 503);
  }
}
