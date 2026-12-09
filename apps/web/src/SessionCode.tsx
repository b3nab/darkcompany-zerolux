import { cn } from "cn";
import { useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { ArrowLeftIcon, PlusIcon, XIcon } from "lucide-react";
import {
  closeTerminal,
  errorMessage,
  followTerminal,
  openTerminal,
  resizeTerminal,
  sessionTerminals,
  terminalReader,
  terminalWriter,
  sessionFile,
  useSessionFiles,
  writeTerminal,
} from "@zerolux/chat";
import type { ChatSession, Perform, TerminalInfo } from "@zerolux/chat";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTheme } from "./theme";
import { NotedLines } from "@/components/diff";
import { InTabs } from "./session-panel";

/** The panels of a session's code, opened by its owner beside its work. */
export type CodePane =
  | "files"
  | "terminal"
  | "subagent"
  | "about"
  | "background"
  | "produced"
  /** An extension's panel: `ext:<extension>/<name>`. */
  | `ext:${string}`;

/**
 * A panel's frame: its title and actions on top, then what it shows, scrolling. As a tab of a
 * session's panel, the tab names it and closes it: on top stay only its actions, and a title
 * that is more than its name, as the file it shows.
 */
export function Pane({
  title,
  actions,
  close,
  children,
}: {
  title: ReactNode;
  actions?: ReactNode;
  close: () => void;
  children: ReactNode;
}) {
  const tab = useContext(InTabs);
  const named = tab && typeof title === "string";
  return (
    <section className="flex h-full min-h-0 flex-col bg-background">
      {!(named && !actions) && (
        <header
          className={cn(
            "flex shrink-0 items-center gap-2 border-b px-3",
            tab ? "min-h-11" : "min-h-14",
          )}
        >
          <h2 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
            {!named && title}
          </h2>
          {actions}
          {!tab && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close"
              onClick={close}
            >
              <XIcon />
            </Button>
          )}
        </header>
      )}
      {children}
    </section>
  );
}

/** A path as a list shows it: the file's name, then its folder, faint. */
export function PathName({ path }: { path: string }) {
  const cut = path.replace(/\/$/, "").lastIndexOf("/");
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0 font-mono text-[12.5px]">
        {path.slice(cut + 1)}
      </span>
      {cut > 0 && (
        <span className="truncate font-mono text-[11px] text-faint">
          {path.slice(0, cut)}
        </span>
      )}
    </span>
  );
}

/**
 * The files of the session's folder, found by what is typed, best first; one opened shows its
 * text as it is now, numbered, with notes on its lines for the session.
 */
export function FilesPanel({
  session,
  name,
  revision,
  send,
  close,
  file,
}: {
  session: ChatSession;
  name: string;
  revision: unknown;
  send?: (text: string) => Promise<unknown>;
  close: () => void;
  /** The file it opens on, by its path in the folder. */
  file?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(file);
  const files = useSessionFiles(session.id, query);
  const [read, setRead] = useState<{
    path: string;
    text?: string;
    error?: string;
  }>();
  useEffect(() => {
    if (open === undefined) return;
    let current = true;
    sessionFile(session.id, open).then(
      (text) => current && setRead({ path: open, text }),
      (failed: unknown) =>
        current && setRead({ path: open, error: errorMessage(failed) }),
    );
    return () => {
      current = false;
    };
  }, [session.id, open, revision]);
  const shown = read?.path === open ? read : undefined;
  if (open !== undefined)
    return (
      <Pane
        title={
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="All files"
              onClick={() => setOpen(undefined)}
            >
              <ArrowLeftIcon />
            </Button>
            <PathName path={open} />
          </>
        }
        close={close}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
          {shown?.error && (
            <p role="alert" className="text-sm text-destructive">
              {shown.error}
            </p>
          )}
          {shown?.text !== undefined && (
            <NotedLines
              rows={shown.text.split("\n").map((text, i) => ({
                kind: "same",
                text,
                numbers: [i + 1],
                line: i + 1,
              }))}
              path={open}
              label={open}
              signs={false}
              to={name}
              send={send}
            />
          )}
        </div>
      </Pane>
    );
  return (
    <Pane title="Files" close={close}>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        <Input
          type="search"
          aria-label="Find a file"
          placeholder="Find a file"
          value={query}
          autoFocus
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="flex flex-col">
          {files.map((path) => (
            <li key={path}>
              <button
                type="button"
                onClick={() => setOpen(path)}
                className="flex w-full min-w-0 items-center rounded-sm px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <PathName path={path} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Pane>
  );
}

/** A theme color, as the page has it now. */
const color = (name: string) =>
  getComputedStyle(document.documentElement)
    .getPropertyValue(`--color-${name}`)
    .trim();

// The ANSI colors on a light background, as VS Code's light terminal has them; the dark
// background keeps xterm's own.
const LIGHT = {
  black: "#000000",
  red: "#cd3131",
  green: "#00bc00",
  yellow: "#949800",
  blue: "#0451a5",
  magenta: "#bc05bc",
  cyan: "#0598bc",
  white: "#555555",
  brightBlack: "#666666",
  brightRed: "#cd3131",
  brightGreen: "#14ce14",
  brightYellow: "#b5ba00",
  brightBlue: "#0451a5",
  brightMagenta: "#bc05bc",
  brightCyan: "#0598bc",
  brightWhite: "#a5a5a5",
};

/** The terminal's colors from the theme in use. */
function terminalTheme(dark: boolean) {
  return {
    ...(dark ? {} : LIGHT),
    background: color("background"),
    foreground: color("foreground"),
    cursor: color("foreground"),
    cursorAccent: color("background"),
    selectionBackground: color("faint"),
  };
}

/**
 * One terminal, drawn by xterm.js: its output from all the kernel keeps, then as it comes;
 * what is typed goes to its shell, in order; its size follows the panel.
 */
function TerminalScreen({
  terminal,
  ended,
}: {
  terminal: TerminalInfo;
  ended: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const screen = useRef<Terminal>(null);
  const { resolved, theme } = useTheme();
  const done = useRef(ended);
  done.current = ended;
  useEffect(() => {
    if (!host.current) return;
    const xterm = new Terminal({
      fontFamily: getComputedStyle(document.documentElement)
        .getPropertyValue("--font-mono")
        .trim(),
      fontSize: 12.5,
      cursorBlink: true,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    xterm.loadAddon(fit);
    xterm.open(host.current);
    const write = terminalWriter((data) => writeTerminal(terminal.id, data));
    const typed = xterm.onData((data) => void write(data));
    const resized = xterm.onResize(
      ({ cols, rows }) =>
        void resizeTerminal(terminal.id, { cols, rows }).catch(() => {}),
    );
    fit.fit();
    if (xterm.cols !== terminal.cols || xterm.rows !== terminal.rows)
      void resizeTerminal(terminal.id, {
        cols: xterm.cols,
        rows: xterm.rows,
      }).catch(() => {});
    const watch = new ResizeObserver(() => fit.fit());
    watch.observe(host.current);
    const stop = followTerminal(
      terminal.id,
      // A restarted kernel finds a joined computer's terminal again from its session's list.
      terminalReader(terminal.id, undefined, terminal.session_id),
      (data) =>
        xterm.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))),
      () => done.current(),
    );
    screen.current = xterm;
    xterm.focus();
    return () => {
      stop();
      watch.disconnect();
      typed.dispose();
      resized.dispose();
      xterm.dispose();
      screen.current = null;
    };
    // A terminal's size at first is read once; later sizes come from the panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminal.id]);
  useEffect(() => {
    if (screen.current)
      screen.current.options.theme = terminalTheme(resolved === "dark");
  }, [resolved, theme]);
  return <div ref={host} className="min-h-0 flex-1 overflow-hidden p-2" />;
}

/**
 * The session's terminals, shells in its folder on the kernel's host: one opens when there is
 * none, more beside it; each stays until closed or until the session stops.
 */
export function TerminalPanel({
  session,
  perform,
  close,
}: {
  session: ChatSession;
  perform: Perform;
  close: () => void;
}) {
  const [terminals, setTerminals] = useState<TerminalInfo[]>();
  const [shown, setShown] = useState<string>();
  const [error, setError] = useState("");
  const add = () =>
    perform(async () => {
      const terminal = await openTerminal(session.id, { cols: 80, rows: 24 });
      setTerminals((all) => [...(all ?? []), terminal]);
      setShown(terminal.id);
    });
  useEffect(() => {
    let current = true;
    sessionTerminals(session.id).then(
      (found) => {
        if (!current) return;
        const live = found.filter((terminal) => !terminal.ended);
        setTerminals(live);
        if (live.length) setShown(live[0]!.id);
        else void add();
      },
      (failed: unknown) => current && setError(errorMessage(failed)),
    );
    return () => {
      current = false;
    };
    // The session's terminals are read when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);
  const terminal = terminals?.find((t) => t.id === shown);
  const ended = (id: string) =>
    setTerminals((all) =>
      all?.map((t) => (t.id === id ? { ...t, ended: true } : t)),
    );
  const remove = (id: string) =>
    perform(async () => {
      await closeTerminal(id);
      const rest = (terminals ?? []).filter((t) => t.id !== id);
      setTerminals(rest);
      if (shown === id) setShown(rest[0]?.id);
    });
  return (
    <Pane
      title={
        <span className="flex min-w-0 items-center gap-1 overflow-x-auto">
          {(terminals ?? []).map((t, i) => (
            <span
              key={t.id}
              className={cn(
                "flex shrink-0 items-center rounded-sm text-[13px]",
                t.id === shown ? "bg-accent" : "text-muted-foreground",
              )}
            >
              <button
                type="button"
                aria-pressed={t.id === shown}
                onClick={() => setShown(t.id)}
                className="px-2 py-1 font-mono outline-none"
              >
                Shell {i + 1}
                {t.ended && " · ended"}
              </button>
              <button
                type="button"
                aria-label={`Close shell ${i + 1}`}
                onClick={() => void remove(t.id)}
                className="pr-1.5 text-faint hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
        </span>
      }
      actions={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="New terminal"
          onClick={() => void add()}
        >
          <PlusIcon />
        </Button>
      }
      close={close}
    >
      {error && (
        <p role="alert" className="p-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {terminal && (
        <TerminalScreen
          key={terminal.id}
          terminal={terminal}
          ended={() => ended(terminal.id)}
        />
      )}
      {terminals?.length === 0 && (
        <p className="p-3 text-sm text-muted-foreground">No terminal open.</p>
      )}
    </Pane>
  );
}
