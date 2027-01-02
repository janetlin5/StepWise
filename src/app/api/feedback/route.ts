import { containsDirectIdentifier, PRIVACY_NOTICE } from "@/lib/studentSafety";
import { preflightRequest, admitVerifiedAccount } from "@/lib/requestAdmission";
import { ApiInputError, readJsonObject, isAllowedRequestOrigin, isWriteLimitError, feedbackPagePath, MAX_FEEDBACK_MESSAGE_CHARS } from "@/lib/apiSecurity";
import { NextResponse } from "next/server";
import { createSupabaseServerClient, getAuthenticatedUser, getBearerToken } from "@/lib/usageLimits";

const allowedCategories = new Set(["Tutor response issue","Screenshot problem","Bug","Suggestion","Question","Other"]);
export async function POST(request: Request) {
  const admission = preflightRequest(request, "feedback");
  if (admission) return admission;
  try {
    if (!isAllowedRequestOrigin(request)) return NextResponse.json({message:"Forbidden."},{status:403});
    const body=await readJsonObject(request,32000,["message","category","pageUrl"]);
    const message=typeof body.message==="string"?body.message.trim():"";
    if (!message || message.length>MAX_FEEDBACK_MESSAGE_CHARS) return NextResponse.json({message:"Send a short note (up to 2,000 characters)."},{status:400});
    if (containsDirectIdentifier(message)) return NextResponse.json({message:PRIVACY_NOTICE},{status:400,headers:{"Cache-Control":"no-store"}});
    const token=getBearerToken(request);
    const user=await getAuthenticatedUser(token);
    if (user && !user.is_anonymous) {
      const accountAdmission = admitVerifiedAccount("feedback", user.id);
      if (accountAdmission) return accountAdmission;
    }
    if (!user || user.is_anonymous) return NextResponse.json({message:"Sign in to send feedback."},{status:401});
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return NextResponse.json({message:"Feedback unavailable."},{status:503});
    const category=typeof body.category==="string" && allowedCategories.has(body.category)?body.category:"Other";
    // Do not retain client-provided tutoring context, full URLs, or browser fingerprints.
    const {error}=await createSupabaseServerClient(null).from("feedback_events").insert({
      user_id:user.id,category,message,page_url:feedbackPagePath(body.pageUrl),context:{},browser:{}
    });
    if (isWriteLimitError(error)) return NextResponse.json({message:"Daily feedback limit reached. Try again tomorrow."},{status:429});
    if (error) {console.error("Feedback insert failed");return NextResponse.json({message:"Could not send feedback."},{status:500});}
    return NextResponse.json({message:"Thanks. This helps make StepWise better."});
  } catch(error) {
    if (error instanceof ApiInputError) return NextResponse.json({message:error.message},{status:error.status});
    console.error("Feedback request failed");
    return NextResponse.json({message:"Could not send feedback."},{status:500});
  }
}
