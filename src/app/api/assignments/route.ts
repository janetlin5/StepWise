import { preflightRequest, admitVerifiedAccount } from "@/lib/requestAdmission";
import { NextResponse } from "next/server";
import { ApiInputError, isWriteLimitError, isAllowedRequestOrigin, readJsonObject, requireTextWithinLimit } from "@/lib/apiSecurity";
import { createSupabaseServerClient, getAuthenticatedUser, getBearerToken } from "@/lib/usageLimits";

export async function POST(request: Request) {
  const admission = preflightRequest(request, "assignments");
  if (admission) return admission;
  if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const token = getBearerToken(request);
    const user = await getAuthenticatedUser(token);
    if (user && !user.is_anonymous) {
      const accountAdmission = admitVerifiedAccount("assignments", user.id);
      if (accountAdmission) return accountAdmission;
    }
    if (!user || user.is_anonymous) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return NextResponse.json({ error: "Assignment service unavailable." }, { status: 503 });
    const body = await readJsonObject(request, 48000);
    const db = createSupabaseServerClient(null);
    if (body.action === "create") {
      const title = requireTextWithinLimit(body.title, 200);
      const dueDate = requireTextWithinLimit(body.dueDate, 10);
      if (!title || (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate))) throw new ApiInputError("Invalid assignment title or date.");
      if (dueDate) {
        const date = new Date(dueDate + "T00:00:00Z");
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dueDate) throw new ApiInputError("Invalid due date.");
      }
      const { error } = await db.from("assignments").insert({ user_id: user.id, title, course: "Algebra 1", due_date: dueDate || null });
      if (isWriteLimitError(error)) return NextResponse.json({ error: "Daily assignment limit reached. Please try again tomorrow." }, { status: 429 });
      if (error) return NextResponse.json({ error: "Could not save assignment." }, { status: 500 });
      return NextResponse.json({ ok: true }, { status: 201 });
    }
    if (body.action === "addProblem") {
      const assignmentId = requireTextWithinLimit(body.assignmentId, 36);
      const question = requireTextWithinLimit(body.question, 8000);
      const attempt = requireTextWithinLimit(body.attempt, 8000);
      if (!question || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assignmentId)) throw new ApiInputError("Invalid assignment or problem.");
      const { data: assignment, error: lookupError } = await db.from("assignments").select("id").eq("id", assignmentId).eq("user_id", user.id).maybeSingle();
      if (lookupError) return NextResponse.json({ error: "Could not check assignment." }, { status: 500 });
      if (!assignment) return NextResponse.json({ error: "Assignment not found." }, { status: 404 });
      const { data, error } = await db.from("assignment_problems").insert({ user_id: user.id, assignment_id: assignmentId, question, attempt: attempt || null }).select("id, user_id, assignment_id, question, attempt, created_at").single();
      if (isWriteLimitError(error)) return NextResponse.json({ error: "Daily problem limit reached. Please try again tomorrow." }, { status: 429 });
      if (error) return NextResponse.json({ error: error.code === "23505" ? "That problem is already saved." : "Could not save problem." }, { status: error.code === "23505" ? 409 : 500 });
      return NextResponse.json({ data }, { status: 201 });
    }
    throw new ApiInputError("Invalid assignment action.");
  } catch (error) {
    if (error instanceof ApiInputError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Assignment service unavailable." }, { status: 500 });
  }
}
