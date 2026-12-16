import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { errorMessage, lineComment, parseGitDiff } from "@zerolux/chat";
import type { GitDiffLine } from "@zerolux/chat";
import { diffParts } from "@zerolux/ui/host";
import type { DiffPart } from "@zerolux/ui";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** A numbered line of a diff or a file: its kind, its text, and the line a note names. */
export interface Row {
  kind: GitDiffLine["kind"];
  text: string;
  /** Before and after for a diff, one for a file; none for a hunk's header. */
  numbers: (number | undefined)[];
  /** The line a note on it names: the file after, or before for a removed one. */
  line: number;
}

/**
 * Numbered lines of a file. Choosing a line's number, and another with Shift, opens a note on
 * those lines, given to `send` as the words to write: the file, the lines, then the note. It
 * stays open, with what went wrong, until they are sent.
 */
export function NotedLines({
  rows,
  path,
  label,
  signs,
  to,
  send,
  parts,
  at,
}: {
  rows: Row[];
  path: string;
  label: string;
  /** A diff marks what was added and removed. */
  signs: boolean;
  /** The line it opens on, marked and in sight: the one an agent's words named. */
  at?: number;
  /** Whom the note goes to, by name. */
  to?: string;
  /** Takes a note; without it, the lines are only read. */
  send?: (text: string) => Promise<unknown>;
  /** What can be done with a part of a diff, on its `@@` line. */
  parts?: (part: DiffPart) => ReactNode;
}) {
  const cut = useMemo(() => diffParts(rows), [rows]);
  // The named line is brought in sight once, when it is first drawn.
  const reached = useRef(false);
  const reach = (node: HTMLDivElement | null) => {
    if (!node || reached.current) return;
    reached.current = true;
    node.scrollIntoView?.({ block: "center" });
  };
  const [chosen, setChosen] = useState<{ from: number; to: number }>();
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const range = chosen && {
    from: Math.min(chosen.from, chosen.to),
    to: Math.max(chosen.from, chosen.to),
  };
  const noteBox = range && (
    <form
      className="flex flex-col gap-2 border-y bg-card p-2 font-sans"
      onSubmit={(event) => {
        event.preventDefault();
        if (!note.trim() || !send || sending) return;
        setSending(true);
        setError("");
        send(
          lineComment(path, rows[range.from]!.line, rows[range.to]!.line, note),
        )
          .then(
            () => {
              setNote("");
              setChosen(undefined);
            },
            (problem: unknown) => setError(errorMessage(problem)),
          )
          .finally(() => setSending(false));
      }}
    >
      <Textarea
        aria-label="Note on these lines"
        placeholder="Note"
        value={note}
        rows={2}
        autoFocus
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            setChosen(undefined);
          }
        }}
        className="min-h-14 text-sm"
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={sending || !note.trim()}>
          {to ? `Send to ${to}` : "Send"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setChosen(undefined)}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
  return (
    <div
      role="table"
      aria-label={label}
      className="overflow-x-auto rounded-md border py-1 font-mono text-[12px]"
    >
      {rows.map((row, i) => (
        <div key={i} role="rowgroup">
          <div
            role="row"
            ref={
              at !== undefined && row.kind !== "hunk" && row.line === at
                ? reach
                : undefined
            }
            className={cn(
              "flex min-w-max",
              row.kind === "hunk" && "bg-muted/60 text-faint",
              row.kind === "added" && "bg-success/10",
              row.kind === "removed" && "bg-destructive/10",
              at !== undefined &&
                row.kind !== "hunk" &&
                row.line === at &&
                "bg-primary/10",
              range && i >= range.from && i <= range.to && "bg-primary/15",
            )}
          >
            {row.kind === "hunk" ? (
              <>
                <span className="flex-1 px-3 py-0.5">{row.text}</span>
                {parts && cut[i] && (
                  // In sight at the end of the box, however far the lines are scrolled.
                  <span className="sticky right-0 flex items-center gap-0.5 bg-muted px-1 font-sans">
                    {parts(cut[i])}
                  </span>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={`Note on line ${row.line}`}
                  disabled={!send}
                  onClick={(event) =>
                    setChosen(
                      event.shiftKey && chosen
                        ? { ...chosen, to: i }
                        : { from: i, to: i },
                    )
                  }
                  className="flex shrink-0 text-faint select-none enabled:hover:text-foreground"
                >
                  {row.numbers.map((number, n) => (
                    <span key={n} className="w-10 pr-1 text-right">
                      {number}
                    </span>
                  ))}
                </button>
                {signs && (
                  <span
                    aria-hidden
                    className={cn(
                      "w-4 shrink-0 text-center select-none",
                      row.kind === "added" && "text-success",
                      row.kind === "removed" && "text-destructive",
                    )}
                  >
                    {row.kind === "added"
                      ? "+"
                      : row.kind === "removed"
                        ? "−"
                        : ""}
                  </span>
                )}
                <span className="pr-3 pl-2 whitespace-pre">
                  {row.text || " "}
                </span>
              </>
            )}
          </div>
          {range?.to === i && noteBox}
        </div>
      ))}
    </div>
  );
}

/**
 * One file's unified diff as git gives it: how much it adds and removes, then its lines numbered
 * before and after, with notes on them. A binary file has no lines.
 */
export function Diff({
  patch,
  path,
  to,
  onNote,
  parts,
}: {
  patch: string;
  path: string;
  to?: string;
  onNote?: (text: string) => Promise<void>;
  parts?: (part: DiffPart) => ReactNode;
}) {
  const diff = useMemo(() => parseGitDiff(patch), [patch]);
  const rows = useMemo(
    () =>
      diff.lines.map((line) => ({
        kind: line.kind,
        text: line.text,
        numbers: [line.old, line.new],
        line: line.new ?? line.old ?? 0,
      })),
    [diff],
  );
  if (diff.binary)
    return <p className="text-sm text-muted-foreground">Binary file.</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="font-mono text-[11px] text-faint">
        <span className="text-success">+{diff.added}</span>{" "}
        <span className="text-destructive">−{diff.removed}</span>
      </p>
      <NotedLines
        rows={rows}
        path={path}
        label={`Diff of ${path}`}
        signs
        to={to}
        send={onNote}
        parts={parts}
      />
    </div>
  );
}
