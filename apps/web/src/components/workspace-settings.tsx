import { useState } from "react";
import { creationDateLabel } from "@zerolux/chat";
import type { WorkspaceInfo } from "@zerolux/chat";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** The workspace's shared name, and when it began. */
export function WorkspaceSettings({
  workspace,
  busy,
  error,
  save,
}: {
  workspace: WorkspaceInfo;
  busy: boolean;
  error: string;
  save: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(workspace.name);
  const changed = name.trim() !== workspace.name;
  return (
    <section aria-label="Workspace settings" className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && changed && name.trim()) void save(name.trim());
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="workspace-name">Workspace name</Label>
          <Input
            id="workspace-name"
            name="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            disabled={busy}
            required
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button
          type="submit"
          className="self-start"
          disabled={busy || !changed || !name.trim()}
        >
          {busy ? "Saving…" : "Save name"}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">
        {creationDateLabel(workspace)}
      </p>
    </section>
  );
}
