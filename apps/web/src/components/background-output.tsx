import { createContext, useEffect, useMemo, useRef, useState } from "react";
import {
  backgroundState,
  plainOutput,
  useBackgroundOutput,
} from "@zerolux/chat";
import type { BackgroundCommand } from "@zerolux/chat";

/** The commands of the session shown, the same list as in its Overview. */
export const SessionCommands = createContext<BackgroundCommand[] | undefined>(
  undefined,
);

/** How a background command stands; while it runs, its time counted live. */
export function CommandState({ command }: { command: BackgroundCommand }) {
  const running = command.status === "running";
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return (
    <span
      data-status={command.status}
      className={
        command.error || command.exit_code ? "text-attention" : undefined
      }
    >
      {backgroundState(command, now)}
    </span>
  );
}

/** A tool or background command's output, following its end unless scrolled up. */
export function LiveOutput({ text }: { text: string }) {
  const view = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  useEffect(() => {
    if (following.current && view.current)
      view.current.scrollTop = view.current.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={view}
      role="region"
      tabIndex={0}
      aria-label="Output so far"
      onScroll={({ currentTarget: pre }) => {
        following.current =
          pre.scrollHeight - pre.scrollTop - pre.clientHeight < 8;
      }}
      className="max-h-60 overflow-auto rounded-md border bg-muted/50 px-3 py-2 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-words text-muted-foreground"
    >
      {text}
    </pre>
  );
}

export function CommandOutput({
  command,
  fallback,
}: {
  command: BackgroundCommand;
  /** The end already in the session's record, even if the kernel cannot be reached. */
  fallback?: string;
}) {
  const running = command.status === "running";
  const { text, error, loading } = useBackgroundOutput(command.id, running);
  const output = useMemo(
    () => plainOutput(text || fallback || ""),
    [text, fallback],
  );
  const empty = loading
    ? "Reading output…"
    : running
      ? "Nothing printed yet."
      : "No output.";
  return (
    <>
      {command.error && (
        <p role="alert" className="text-xs text-attention">
          {command.error}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-attention">
          {error}
        </p>
      )}
      {(output || !error) && <LiveOutput text={output || empty} />}
    </>
  );
}
