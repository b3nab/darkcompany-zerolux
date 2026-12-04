import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { Button } from "../web/src/components/ui/button";
import { Input } from "../web/src/components/ui/input";
import { Label } from "../web/src/components/ui/label";

export type Network = {
  listen: string;
  port: number;
  expose: string | null;
  publicOrigin: string | null;
  publicLivekitUrl: string | null;
};
export type AdoptionPreview = {
  id: string;
  directory: string;
  database: string;
  workspaceId: string;
  workspaceName: string;
  hostId: string;
  version: string;
  schema: string;
  network: Network;
  externalLivekit: boolean;
};

export function networkAddress(network: Network) {
  if (network.publicOrigin) return network.publicOrigin;
  const host = network.expose ?? network.listen;
  return `http://${host.includes(":") ? `[${host}]` : host}:${network.port}`;
}

export function AdoptionForm({
  id,
  disabled,
  busy,
  adopt,
  cancel,
}: {
  id: string;
  disabled: boolean;
  busy: (value: boolean) => void;
  adopt: (directory: string) => Promise<void>;
  cancel: () => void;
}) {
  const [directory, setDirectory] = useState("");
  const [preview, setPreview] = useState<AdoptionPreview | null>(null);
  const [error, setError] = useState("");
  async function choose() {
    if (disabled) return;
    busy(true);
    setError("");
    try {
      const selected = await invoke<string | null>("choose_folder", {
        start: directory || null,
      });
      if (!selected) return;
      setDirectory(selected);
      setPreview(null);
      setPreview(
        await invoke<AdoptionPreview>("workspace_adoption_preview", {
          id,
          directory: selected,
        }),
      );
    } catch (error) {
      setError(String(error));
    } finally {
      busy(false);
    }
  }
  return (
    <div className="space-y-3 border-t pt-3">
      <p className="text-sm text-muted-foreground">
        Choose this workspace’s folder on this computer. Its files stay in
        place.
      </p>
      <div className="space-y-2">
        <Label htmlFor={`adopt-${id}`}>Workspace folder</Label>
        <div className="flex gap-2">
          <Input id={`adopt-${id}`} value={directory} readOnly />
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void choose()}
          >
            Browse…
          </Button>
        </div>
      </div>
      {preview && (
        <div className="space-y-1 text-sm">
          <p className="font-medium">{preview.workspaceName}</p>
          <p className="break-all text-xs text-muted-foreground">
            {preview.workspaceId}
          </p>
          <p className="break-all text-muted-foreground">
            {networkAddress(preview.network)}
          </p>
          {preview.externalLivekit && (
            <p className="text-muted-foreground">
              Uses your existing call server.
            </p>
          )}
          <p className="text-muted-foreground">
            The workspace will restart. Keep ZeroLux open to use it from your
            other devices.
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          disabled={disabled || !preview}
          onClick={() => preview && void adopt(preview.directory)}
        >
          Run with this app
        </Button>
        <Button variant="ghost" disabled={disabled} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
