import { useEffect, useState } from "react";
import { FileIcon } from "lucide-react";
import { Link } from "react-router";
import {
  producedGroups,
  producedLabels,
  producedLetters,
  producedPath,
  STORAGE,
  storedPlaces,
  useProduced,
  useStorage,
  useUiPieces,
} from "@zerolux/chat";
import type { ProducedFile, StoredPlace } from "@zerolux/chat";
import { cn } from "cn";
import { Pane, PathName } from "./SessionCode";
import { pageAddress } from "./shell";
import { Eyebrow } from "@/components/presence";
import { Copy } from "@/components/tool-call";
import { Button } from "@/components/ui/button";

/**
 * What an agent's own tools wrote or changed, in a session or across its sessions: by the day,
 * the newest first, and apart what Storage holds of it. A file in its session's folder opens
 * in the file viewer; one outside gives its path.
 */
export function ProducedPanel({
  session,
  agent,
  revision,
  open,
  close,
}: {
  session: string;
  /** Its agent, where the session is a chapter of its thread: all its sessions' can be shown. */
  agent?: string;
  /** Read again when it changes, as a session's record grows. */
  revision: unknown;
  /** Opens a file of its session's folder, by its path from there. */
  open?: (file: ProducedFile, path: string) => void;
  close: () => void;
}) {
  const [all, setAll] = useState(false);
  const { produced, error } = useProduced(
    all && agent ? { actor: agent } : { session },
    revision,
  );
  const storage = useStorage();
  // Storage's own page of files, where the workspace has it: what it holds opens there.
  const files = useUiPieces("page").some(
    (piece) => piece.extension === STORAGE && piece.name === "files",
  );
  const paths = (produced?.files ?? []).map((file) => file.path).join("\n");
  const [stored, setStored] = useState<StoredPlace[]>([]);
  useEffect(() => {
    if (!storage.available || !paths) return setStored([]);
    let live = true;
    storedPlaces(paths.split("\n")).then(
      (found) => live && setStored(found),
      // Without its places, each file stays under its day.
      () => live && setStored([]),
    );
    return () => {
      live = false;
    };
  }, [storage.available, paths]);
  const groups = producedGroups(produced?.files ?? [], stored);
  return (
    <Pane
      title="Produced"
      close={close}
      actions={
        agent && (
          <div role="radiogroup" aria-label="Whose" className="flex gap-1">
            {(
              [
                [false, "This session"],
                [true, "All sessions"],
              ] as const
            ).map(([whole, label]) => (
              <Button
                key={label}
                role="radio"
                aria-checked={all === whole}
                variant={all === whole ? "secondary" : "ghost"}
                size="xs"
                onClick={() => setAll(whole)}
              >
                {label}
              </Button>
            ))}
          </div>
        )
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto py-3">
        {error && (
          <p role="alert" className="px-3 text-sm text-destructive">
            {error}
          </p>
        )}
        {!produced && !error && (
          <p role="status" className="px-3 text-sm text-muted-foreground">
            Loading…
          </p>
        )}
        {produced && !produced.complete && (
          <p className="px-3 text-sm text-attention">
            Some changes were not recorded.
          </p>
        )}
        {produced?.files.length === 0 && (
          <p className="px-3 text-sm text-muted-foreground">
            Nothing produced yet.
          </p>
        )}
        {groups.days.map((group) => (
          <Group key={group.day} label={group.day}>
            {group.files.map((file) => (
              <Row key={file.path} file={file} open={open} />
            ))}
          </Group>
        ))}
        {groups.stored.length > 0 && (
          <Group label="In Storage">
            {groups.stored.map(({ file, place }) => (
              <Row
                key={file.path}
                file={file}
                place={place}
                open={open}
                to={
                  files
                    ? pageAddress(STORAGE, "files", {
                        location: place.location,
                        path: place.path,
                      })
                    : undefined
                }
              />
            ))}
          </Group>
        )}
      </div>
    </Pane>
  );
}

function Group({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={label || undefined} className="flex flex-col gap-1">
      {label && <Eyebrow className="px-3">{label}</Eyebrow>}
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

const row = "flex w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left";

/** A produced file: how it changed and where it is, or where Storage holds it. */
function Row({
  file,
  place,
  open,
  to,
}: {
  file: ProducedFile;
  place?: StoredPlace;
  open?: (file: ProducedFile, path: string) => void;
  /** Where Storage shows it: its Files page, opened on it. */
  to?: string;
}) {
  const path = producedPath(file);
  const inside = path !== file.path;
  const body = (
    <>
      {place ? (
        <FileIcon aria-hidden className="size-3.5 shrink-0 text-faint" />
      ) : (
        <span
          title={producedLabels[file.change]}
          className={cn(
            "w-3 shrink-0 text-center font-mono text-[11px] font-medium",
            file.change === "added"
              ? "text-success"
              : file.change === "deleted"
                ? "text-destructive"
                : "text-attention",
          )}
        >
          {producedLetters[file.change]}
        </span>
      )}
      <PathName path={place ? `${place.name}/${place.path}` : path} />
    </>
  );
  return (
    <li>
      {to ? (
        <Link
          to={to}
          className={cn(
            row,
            "outline-none hover:bg-accent focus-visible:bg-accent",
          )}
        >
          {body}
        </Link>
      ) : open && inside && file.change !== "deleted" ? (
        <button
          type="button"
          onClick={() => open(file, path)}
          className={cn(
            row,
            "outline-none hover:bg-accent focus-visible:bg-accent",
          )}
        >
          {body}
        </button>
      ) : (
        <div className={row}>
          {body}
          {!inside && <Copy text={file.path} className="ml-auto opacity-100" />}
        </div>
      )}
    </li>
  );
}
