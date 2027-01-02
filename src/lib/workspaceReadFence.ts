// A read may commit UI state only while it is the newest read of its kind
// and the workspace still belongs to the initiating account.
type ReadKind = "history" | "conversation";

export function createWorkspaceReadFence() {
  const epochs: Record<ReadKind, number> = { history: 0, conversation: 0 };
  return {
    begin(kind: ReadKind, ownsWorkspace: () => boolean) {
      const epoch = ++epochs[kind];
      return () => epoch === epochs[kind] && ownsWorkspace();
    },
    invalidate(kind: ReadKind) {
      epochs[kind]++;
    },
    invalidateAll() {
      epochs.history++;
      epochs.conversation++;
    },
  };
}
