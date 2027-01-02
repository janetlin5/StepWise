// UI-only guard. Server APIs must still verify the JWT, session and eligibility.
type WorkspaceSession = { user: { id: string; is_anonymous?: boolean }; access_token: string } | null | undefined;

export function accountWorkspaceUser(session: WorkspaceSession): string | null {
  return session?.access_token && session.user.id && session.user.is_anonymous !== true
    ? session.user.id
    : null;
}

export function accountWorkspaceAuthorization(session: WorkspaceSession, expectedUserId: string): Record<string, string> {
  if (!session || accountWorkspaceUser(session) !== expectedUserId || !expectedUserId) {
    throw new Error("Sign in to an eligible account to continue.");
  }
  return { Authorization: `Bearer ${session.access_token}` };
}
