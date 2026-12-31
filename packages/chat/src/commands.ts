import { useEffect, useState } from "react";
import { kernelUrl, request } from "./client";

/** The controls of the apps that do what a command of a harness's own terminal does. */
export type CommandControl =
  | "model"
  | "mode"
  | "rename"
  | "new"
  | "sessions"
  | "fork"
  | "archive"
  | "overview"
  | "usage"
  | "background"
  | "changes"
  | "copy"
  | "export"
  | "accounts"
  | "aside"
  | "file";

/**
 * A command offered in a session's box, written as in its harness's terminal: one the harness
 * lists and runs itself, or one it keeps for its own terminal, done for it.
 */
export interface SessionCommand {
  name: string;
  /** What to write to run it: `/name`, or `$name` for a Codex skill. */
  invoke: string;
  /** What it does, as the menu above the box says it. */
  description: string;
  /** What it takes after it, as its harness says. */
  hint?: string;
  /** Alone, it opens this control. */
  does?: CommandControl;
  /** The kernel runs it with what follows it: it is no input of the session's. */
  runs?: boolean;
}

/** The commands of a session. */
export interface SessionCommands {
  commands: SessionCommand[];
  /** Those of its harness's own terminal alone, by name. */
  elsewhere: string[];
}

/** What a text in a session's box is, by the session's commands. */
export type TypedText =
  /** Words to the session, its harness's own commands among them. */
  | { kind: "words"; text: string }
  | { kind: "open"; does: CommandControl; args: string }
  | { kind: "run"; text: string }
  | { kind: "elsewhere"; name: string };

/**
 * Reads what is sent from a session's box. A command that takes nothing after it, with words
 * after it, begins a sentence, as its harness reads it.
 */
export function typedText(
  text: string,
  { commands, elsewhere }: SessionCommands,
): TypedText {
  const words = text.trim();
  const typed = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(words);
  if (!typed) return { kind: "words", text: words };
  const name = typed[1]!.toLowerCase();
  const args = typed[2]?.trim() ?? "";
  const command = commands.find((c) => c.invoke.toLowerCase() === `/${name}`);
  if (!command)
    return !args && elsewhere.includes(name)
      ? { kind: "elsewhere", name }
      : { kind: "words", text: words };
  // The phone's keyboard may capitalize the first letter.
  const written = args ? `${command.invoke} ${args}` : command.invoke;
  const { does, runs, hint } = command;
  if ((!does && !runs) || (args && !hint))
    return { kind: "words", text: does || runs ? words : written };
  return does && !(args && runs)
    ? { kind: "open", does, args }
    : { kind: "run", text: written };
}

/** The commands that match what is typed so far, for the menu above the box. */
export function commandsFor(
  text: string,
  commands: SessionCommand[],
): SessionCommand[] {
  const typed = /^[/$]\S*$/.exec(text);
  if (!typed) return [];
  const prefix = typed[0].toLowerCase();
  return commands.filter((command) =>
    command.invoke.toLowerCase().startsWith(prefix),
  );
}

interface Listed {
  name: string;
  description?: string | null;
  argument_hint?: string | null;
  invoke: string;
  does?: CommandControl;
  runs?: boolean;
}

const none: SessionCommands = { commands: [], elsewhere: [] };

/** The commands and skills of a session, as the kernel lists them. None while they load. */
export function useSessionCommands(
  sessionId: string,
  kernel = kernelUrl(),
  /** Read again when it changes, as `skillsRevision` does with the harness's skills. */
  revision?: unknown,
): SessionCommands {
  const [listed, setListed] = useState<{ key: string; all: SessionCommands }>();
  const key = `${kernel}\n${sessionId}`;
  useEffect(() => {
    const controller = new AbortController();
    void request<{ commands: Listed[]; elsewhere?: string[] }>(
      kernel,
      `/sessions/${encodeURIComponent(sessionId)}/commands`,
      undefined,
      controller.signal,
    ).then(
      ({ commands, elsewhere = [] }) =>
        setListed({
          key,
          all: {
            commands: commands.map(
              ({ argument_hint, description, ...rest }) => ({
                ...rest,
                description: description ?? "",
                hint: argument_hint ?? undefined,
              }),
            ),
            elsewhere,
          },
        }),
      // Without them, what is written goes to the session, whose kernel knows them.
      () => undefined,
    );
    return () => controller.abort();
  }, [kernel, sessionId, key, revision]);
  return listed?.key === key ? listed.all : none;
}

/** What changes when a skill comes, goes or is turned on or off: its command with it. */
export const skillsRevision = (skills?: { name: string; on: boolean }[]) =>
  skills?.map((one) => `${one.name}:${one.on}`).join() ?? "";
