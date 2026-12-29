import { useCallback, useEffect, useState } from "react";
import { errorMessage, kernelUrl, request } from "./client";
import { spanLabel } from "./session-events";

/** A command a session runs in the background, in its folder on the kernel's computer. */
export interface BackgroundCommand {
  id: string;
  session_id: string;
  command: string;
  folder: string;
  status: "running" | "exited" | "stopped" | "lost";
  exit_code: number | null;
  started_at: number;
  ended_at: number | null;
  /** When the session was given how it ended. */
  told_at: number | null;
  error: string | null;
}

/**
 * How a background command ended, read back from what ZeroLux told its session: the command,
 * its exit code when known, how long it ran, and the end of what it printed.
 */
export function backgroundEnded(notice: string) {
  const found =
    /^Background command (\S+) ended: exit code (\d+|unknown), after (\d+) s\.\n\$ ([\s\S]*?)\n```\n([\s\S]*?)\n?```\s*$/.exec(
      notice,
    );
  return found
    ? {
        id: found[1]!,
        command: found[4]!,
        exit: found[2] === "unknown" ? null : Number(found[2]),
        seconds: Number(found[3]),
        output: found[5]!,
      }
    : undefined;
}

/**
 * What ZeroLux told a session, in a line: a background command by its command and how it
 * ended, anything else by its first line.
 */
export function toldLine(told: string) {
  const ended = backgroundEnded(told);
  return ended
    ? `${ended.command.split("\n")[0]} · ${ended.exit === null ? "ended" : `exit ${ended.exit}`}`
    : (told.split("\n")[0] ?? "");
}

/** A piece of a background command's output from an offset, and where to read on. */
export interface BackgroundOutput {
  start: number;
  text: string;
  next: number;
  /** How long the output is now. */
  end: number;
}

/** The kernel's notice that a background command started, ended or was stopped. */
export interface BackgroundNotice {
  type: "background_command.changed";
  background_command_id: string;
  session_id: string;
  status: BackgroundCommand["status"];
}

const states: Record<BackgroundCommand["status"], string> = {
  running: "Running",
  exited: "Exited",
  stopped: "Stopped",
  lost: "Lost",
};

/** A background command in a few words: how it stands, with its exit code, and how long it ran. */
export function backgroundState(command: BackgroundCommand, now = Date.now()) {
  const end = command.status === "running" ? now : command.ended_at;
  return [
    command.status === "exited" && command.exit_code !== null
      ? `Exited ${command.exit_code}`
      : states[command.status],
    end === null ? null : spanLabel(end - command.started_at),
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Output as plain text: without the escape codes a terminal reads (colors, cursor moves), and
 * with each line as a carriage return last rewrote it, as a progress bar ends.
 */
export const plainOutput = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(
      /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g,
      "",
    )
    .split("\n")
    .map((line) => line.split("\r").filter(Boolean).at(-1) ?? "")
    .join("\n");

/** How often a running background command's output is read. */
const EVERY = 1000;

const listeners = new Map<string, Set<() => void>>();

/** A session's background command changed: its lists read again. */
export function backgroundNotice(notice: BackgroundNotice) {
  listeners.get(notice.session_id)?.forEach((read) => read());
}

/** Notices may have been missed, as after a reconnection: every list reads again. */
export function backgroundResync() {
  listeners.forEach((reads) => reads.forEach((read) => read()));
}

const sessionPath = (id: string) =>
  `/sessions/${encodeURIComponent(id)}/background-commands`;
const commandPath = (id: string) =>
  `/background-commands/${encodeURIComponent(id)}`;

/**
 * A session's background commands, newest first, read again when one changes; and its
 * person's way to run and stop them. Nothing is read without a session.
 */
export function useBackgroundCommands(
  sessionId: string | undefined,
  kernel = kernelUrl(),
) {
  const [read, setRead] = useState<{
    session: string;
    commands?: BackgroundCommand[];
    error?: string;
  }>();
  const session = `${kernel}\n${sessionId}`;
  const reload = useCallback(
    async () =>
      sessionId === undefined
        ? undefined
        : request<{ background_commands: BackgroundCommand[] }>(
            kernel,
            sessionPath(sessionId),
          ).then(
            ({ background_commands }) =>
              setRead({ session, commands: background_commands }),
            (error: unknown) =>
              setRead((was) => ({
                ...(was?.session === session ? was : { session }),
                error: errorMessage(error),
              })),
          ),
    [kernel, sessionId, session],
  );
  useEffect(() => {
    if (sessionId === undefined) return;
    void reload();
    const read = () => void reload();
    const reads = listeners.get(sessionId) ?? new Set();
    reads.add(read);
    listeners.set(sessionId, reads);
    return () => {
      reads.delete(read);
      if (!reads.size) listeners.delete(sessionId);
    };
  }, [sessionId, reload]);
  const current = read?.session === session ? read : undefined;
  // The command as the kernel answered, once the list has it too.
  const andReload = async (
    work: Promise<{ background_command: BackgroundCommand }>,
  ) => {
    const { background_command } = await work;
    await reload();
    return background_command;
  };
  return {
    commands: current?.commands,
    error: current?.error ?? "",
    reload,
    run: (command: string) =>
      andReload(request(kernel, sessionPath(sessionId!), { command })),
    stop: (id: string) =>
      andReload(request(kernel, `${commandPath(id)}/stop`, {})),
  };
}

/** Where reading a background command's output stands: the last part read, and the offset to go on. */
interface BackgroundReading {
  text: string;
  next: number;
}

/**
 * Reads a background command's output on from where `at` stands to the end there is now, in the kernel's
 * bounded pieces, keeping all of it.
 */
export async function readBackgroundOutput(
  id: string,
  at: BackgroundReading,
  kernel = kernelUrl(),
) {
  for (;;) {
    const from = at.next;
    const { output } = await request<{ output: BackgroundOutput }>(
      kernel,
      `${commandPath(id)}?after=${from}`,
    );
    // Another read took this piece meanwhile, and goes on from there.
    if (at.next !== from) return at;
    const moved = output.next > at.next;
    at.text += output.text;
    at.next = output.next;
    // A character cut at the end waits for the next read.
    if (!moved || output.next >= output.end) return at;
  }
}

interface ShownOutput {
  key: string;
  text: string;
  error?: string;
}

// Overview and the session can show the same command. They share the offset
// and the timer only while someone is looking at it.
const outputs = new Map<string, ReturnType<typeof followOutput>>();

function followOutput(key: string, id: string, kernel: string) {
  const readers = new Set<(value: ShownOutput) => void>();
  const at = { text: "", next: 0 };
  let shown: ShownOutput | undefined;
  let running: boolean | undefined;
  let reading = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    reading = true;
    const final = !running;
    let error: string | undefined;
    try {
      await readBackgroundOutput(id, at, kernel);
    } catch (reason) {
      error = errorMessage(reason);
    }
    reading = false;
    if (!readers.size) return;
    if (!shown || shown.text !== at.text || shown.error !== error) {
      const next = { key, text: at.text, error };
      shown = next;
      readers.forEach((show) => show(next));
    }
    if (running) timer = setTimeout(read, EVERY);
    // The command ended during this read. Pick up its last bytes in order.
    else if (!final) void read();
  };
  return {
    watch(show: (value: ShownOutput) => void) {
      readers.add(show);
      if (shown) show(shown);
      return () => {
        readers.delete(show);
        if (readers.size) return;
        clearTimeout(timer);
        outputs.delete(key);
      };
    },
    follow(live: boolean) {
      if (running === live || running === false) return;
      running = live;
      clearTimeout(timer);
      if (!reading) void read();
    },
  };
}

/** Read the whole output, then once a second while running and once more at the end. */
export function useBackgroundOutput(
  id: string | undefined,
  running: boolean,
  kernel = kernelUrl(),
) {
  const key = `${kernel}\n${id}`;
  const [shown, setShown] = useState<ShownOutput>();
  useEffect(() => {
    if (id === undefined) return;
    const output = outputs.get(key) ?? followOutput(key, id, kernel);
    outputs.set(key, output);
    return output.watch(setShown);
  }, [id, kernel, key]);
  useEffect(() => {
    if (id !== undefined) outputs.get(key)?.follow(running);
  }, [key, id, running]);
  const current = shown?.key === key ? shown : undefined;
  return {
    text: current?.text ?? "",
    error: current?.error ?? "",
    loading: id !== undefined && !current,
  };
}
