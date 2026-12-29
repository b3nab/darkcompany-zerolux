import { listKinds } from "@zerolux/chat";
import type { ListKind } from "@zerolux/chat";
import { preference } from "./saved";

/** How the list of conversations shows on this phone. */
export const listView = preference<{ kind: ListKind; folders: boolean }>(
  "list-view",
  { kind: "all", folders: false },
  (value): value is { kind: ListKind; folders: boolean } => {
    const kept = value as { kind?: string; folders?: unknown } | null;
    return (
      !!kept?.kind &&
      kept.kind in listKinds &&
      typeof kept.folders === "boolean"
    );
  },
);
