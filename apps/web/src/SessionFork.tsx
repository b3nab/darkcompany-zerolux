import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { GitForkIcon, HistoryIcon, PencilIcon } from "lucide-react";
import { useKeptEdit, useKeptText } from "@zerolux/chat";
import type { FilesRewind, Perform } from "@zerolux/chat";
import { ON_POINT } from "@/components/session-blocks";
import type { InputBlock } from "@/components/session-blocks";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

/** A fork of the session, from all of it or from before the input at `at`, with words to start. */
export type Fork = (at?: number, text?: string) => Promise<boolean>;

/**
 * What the owner does from one of the session's inputs: edit it in place and continue from
 * that point; or, where the harness keeps checkpoints, put
 * the files back as they were before it, after seeing what that changes.
 */
export function InputActions({
  session,
  input,
  edit,
  rewind,
  busy,
  perform,
}: {
  /** The session's ID: what is written to its input waits there. */
  session: string;
  input: InputBlock;
  /** Continue from this input in the same session. */
  edit?: (at: number, text: string) => Promise<unknown>;
  /** The files as they were before the input; with `dryRun`, only what that would change. */
  rewind?: (at: number, dryRun: boolean) => Promise<FilesRewind>;
  busy: boolean;
  perform: Perform;
}) {
  const [kept, keep] = useKeptEdit(`input:${session}`, [
    { id: String(input.at), text: input.text },
  ]);
  const editing = kept?.text;
  const setEditing = (text?: string) =>
    keep(text === undefined ? undefined : { id: String(input.at), text });
  const [rewinding, setRewinding] = useState<FilesRewind>();
  const sending = useRef(false);
  const submit = async () => {
    if (!edit || !editing?.trim() || sending.current || busy) return;
    sending.current = true;
    try {
      if (
        await perform(async () => {
          await edit(input.at, editing.trim());
        })
      )
        setEditing(undefined);
    } finally {
      sending.current = false;
    }
  };
  if (editing !== undefined)
    return (
      <Below>
        <form
          aria-label="Edit and send again"
          className="flex w-full max-w-[min(40rem,85%)] flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Textarea
            aria-label="Input"
            value={editing}
            rows={3}
            autoFocus
            onChange={(event) => setEditing(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.nativeEvent.isComposing
              )
                return;
              event.preventDefault();
              void submit();
            }}
            className="text-sm"
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditing(undefined)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy || !editing.trim()}>
              Send
            </Button>
          </div>
        </form>
      </Below>
    );
  if (rewinding)
    return (
      <Below>
        <div
          role="alert"
          className="flex max-w-[min(40rem,85%)] flex-col gap-2 rounded-md bg-attention/10 p-3 text-sm"
        >
          {rewinding.canRewind ? (
            <>
              <p>
                Rewind {rewinding.filesChanged?.length ?? 0}{" "}
                {rewinding.filesChanged?.length === 1 ? "file" : "files"} to
                before this input
                {rewinding.insertions !== undefined &&
                  ` (+${rewinding.insertions} −${rewinding.deletions ?? 0})`}
                ?
              </p>
              {!!rewinding.filesChanged?.length && (
                <ul className="font-mono text-[11px] text-muted-foreground">
                  {rewinding.filesChanged.map((file) => (
                    <li key={file} className="truncate">
                      {file}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p>Cannot rewind: {rewinding.error}</p>
          )}
          <div className="flex gap-2">
            {rewinding.canRewind && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void perform(
                    async () => void (await rewind!(input.at, false)),
                  ).then((done) => done && setRewinding(undefined))
                }
              >
                Rewind
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setRewinding(undefined)}
            >
              {rewinding.canRewind ? "Keep them" : "Close"}
            </Button>
          </div>
        </div>
      </Below>
    );
  return (
    <>
      {edit && (
        <BarButton
          label="Edit"
          busy={busy}
          onClick={() => setEditing(input.text)}
        >
          <PencilIcon />
        </BarButton>
      )}
      {rewind && (
        <BarButton
          label="Rewind files"
          busy={busy}
          onClick={() =>
            void perform(async () => setRewinding(await rewind(input.at, true)))
          }
        >
          <HistoryIcon />
        </BarButton>
      )}
    </>
  );
}

/** One of what can be done with a message, by its icon, named on hover. */
function BarButton({
  label,
  busy,
  onClick,
  children,
}: {
  label: string;
  busy: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={onClick}
      className={cn("text-faint hover:text-foreground", ON_POINT)}
    >
      {children}
    </Button>
  );
}

/** On a line of its own under the input's bar, on its side. */
function Below({ children }: { children: ReactNode }) {
  return <div className="flex basis-full justify-end">{children}</div>;
}

/** A new session with the work up to here, this one left as it is. */
export function ForkHere({ fork, busy }: { fork: () => void; busy: boolean }) {
  return (
    <BarButton label="Fork from here" busy={busy} onClick={fork}>
      <GitForkIcon />
    </BarButton>
  );
}

/** A question asked in a fork of the session, so the session itself is not touched. */
export function AskOnTheSide({
  session,
  open,
  close,
  fork,
  busy,
}: {
  /** The session's ID: the question waits there. */
  session: string;
  open: boolean;
  close: () => void;
  fork: Fork;
  busy: boolean;
}) {
  const [question, setQuestion] = useKeptText(`aside:${session}`);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ask on the side</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (question.trim())
              void fork(undefined, question.trim()).then((done) => {
                if (!done) return;
                setQuestion("");
                close();
              });
          }}
        >
          <Textarea
            aria-label="Question"
            placeholder="Question"
            value={question}
            rows={3}
            autoFocus
            onChange={(event) => setQuestion(event.target.value)}
          />
          <Button type="submit" disabled={busy || !question.trim()}>
            Ask in a new session
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
