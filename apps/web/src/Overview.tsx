import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import {
  BotIcon,
  ChevronRightIcon,
  FileIcon,
  PlusIcon,
  SquareIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  holdsAny,
  folderName,
  harnessLabels,
  producedGroups,
  producedLabels,
  pathInFolder,
  producedLetters,
  producedPath,
  rowTime,
  sessionName,
  STORAGE,
  storedPlaces,
  subagentName,
  tokenCount,
  usdCost,
  useProduced,
  useStorage,
  useUiPieces,
} from "@zerolux/chat";
import type {
  ChatSession,
  Perform,
  PlanStep,
  ProducedFile,
  SessionUsage,
  StoredPlace,
  Subagent,
  useBackgroundCommands,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { useMe } from "./AuthGate";
import { openLink } from "./desktop";
import { useFolderChoice } from "./folder-input";
import { pathParts } from "./paths";
import { pageAddress } from "./routes";
import type { HarnessNow, HarnessServer, HarnessWay } from "./harness";
import StatusMark from "./bits/StatusMark";
import { CommandOutput, CommandState } from "@/components/background-output";
import { Copy } from "@/components/tool-call";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";

/** A part of the overview: its name, what one can do there, and its lines. */
function Part({
  title,
  note,
  act,
  children,
}: {
  title: string;
  note?: ReactNode;
  act?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col px-4 py-3">
      <h3 className="flex h-7 items-center gap-2 text-[13px] text-faint">
        {title}
        {note && <span className="tabular-nums">{note}</span>}
        <span className="ml-auto flex items-center gap-1">{act}</span>
      </h3>
      {children}
    </section>
  );
}

/** One line: what it is, what it says, and what can be done with it. */
function Line({
  mark,
  title,
  mono,
  note,
  end,
  open,
  press,
  to,
  children,
}: {
  mark?: ReactNode;
  title: ReactNode;
  mono?: boolean;
  note?: ReactNode;
  end?: ReactNode;
  open?: boolean;
  press?: () => void;
  to?: string;
  children?: ReactNode;
}) {
  const inside = (
    <>
      {mark && (
        <span className="flex w-5 shrink-0 justify-center text-muted-foreground [&>svg]:size-4">
          {mark}
        </span>
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-[13.5px]",
          mono && "font-mono text-[12.5px]",
        )}
      >
        {title}
      </span>
      {note && (
        <span className="shrink-0 text-[12.5px] text-faint tabular-nums">
          {note}
        </span>
      )}
    </>
  );
  const look =
    "flex min-h-8 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-left";
  return (
    <>
      <div className="group/line -mx-2 flex items-center rounded-md pr-1 has-[a,button]:hover:bg-accent">
        {to ? (
          <Link to={to} className={look}>
            {inside}
          </Link>
        ) : press ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={press}
            className={look}
          >
            {inside}
          </button>
        ) : (
          <span className={look}>{inside}</span>
        )}
        {end}
      </div>
      {open && children}
    </>
  );
}

/** A part folded to a line, with what it holds under it. */
function Folded({
  title,
  note,
  tone,
  children,
}: {
  title: string;
  note: string;
  tone?: "asks";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="-mx-2 flex min-h-8 items-center gap-2.5 rounded-md px-2 text-left text-[13.5px] hover:bg-accent"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-faint transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="flex-1">{title}</span>
        <span
          className={cn(
            "text-[12.5px] text-faint tabular-nums",
            tone === "asks" && "text-attention",
          )}
        >
          {note}
        </span>
      </button>
      {open && <div className="mb-1.5 ml-6 flex flex-col">{children}</div>}
    </>
  );
}

/**
 * The files a session's tools wrote or changed, the newest first: eight in sight, the earlier
 * ones and those Storage holds a press away, each with how it changed. An agent's are its
 * session's or all its sessions'. One of the session's folder opens; one outside it gives its
 * path.
 */
export function ProducedFiles({
  session,
  agent,
  revision,
  open,
}: {
  session: string;
  /** Its agent, where the session is one of its own: all its sessions' can be shown. */
  agent?: string;
  /** Read again when it changes, as the session's record grows. */
  revision: unknown;
  /** Opens a file of the session's folder, by its path from there. */
  open?: (path: string) => void;
}) {
  const [all, setAll] = useState(false);
  const { produced, error } = useProduced(
    all && agent ? { actor: agent } : { session },
    revision,
  );
  const storage = useStorage();
  // Storage's own page of files, where the workspace has it: what it holds opens there.
  const page = useUiPieces("page").some(
    (piece) => piece.extension === STORAGE && piece.name === "files",
  );
  const paths = (produced?.files ?? []).map((file) => file.path).join("\n");
  const [stored, setStored] = useState<StoredPlace[]>([]);
  useEffect(() => {
    if (!storage.available || !paths) return setStored([]);
    let live = true;
    storedPlaces(paths.split("\n")).then(
      (found) => live && setStored(found),
      // Without its places, each file stays among the others.
      () => live && setStored([]),
    );
    return () => {
      live = false;
    };
  }, [storage.available, paths]);
  const written = produced?.files ?? [];
  // Its agent's other sessions may have written what this one did not.
  if (produced ? !written.length && produced.complete && !agent : !error)
    return null;
  const groups = producedGroups(written, stored);
  const files = groups.days.flatMap((day) => day.files);
  const line = (file: ProducedFile, place?: StoredPlace) => {
    const path = producedPath(file);
    const inside = path !== file.path;
    const shown = place ? `${place.name}/${place.path}` : path;
    return (
      <div key={file.path} data-file={file.path}>
        <Line
          mark={
            place ? (
              <FileIcon />
            ) : (
              <span
                data-change={file.change}
                title={producedLabels[file.change]}
                className={cn(
                  "font-mono text-[11px] font-medium",
                  file.change === "added"
                    ? "text-success"
                    : file.change === "deleted"
                      ? "text-destructive"
                      : "text-attention",
                )}
              >
                {producedLetters[file.change]}
              </span>
            )
          }
          title={
            <>
              {folderName(shown)}
              <span className="ml-2 text-[12.5px] text-faint">
                {pathParts(shown).folder}
              </span>
            </>
          }
          note={file.at ? rowTime(file.at) : undefined}
          to={
            place && page
              ? pageAddress(STORAGE, "files", {
                  location: place.location,
                  path: place.path,
                })
              : undefined
          }
          press={
            !place &&
            open &&
            inside &&
            file.change !== "deleted" &&
            file.session_id === session
              ? () => open(path)
              : undefined
          }
          end={
            !place &&
            !inside && <Copy text={file.path} className="opacity-100" />
          }
        />
      </div>
    );
  };
  return (
    <Part
      title="Files it wrote"
      note={written.length || undefined}
      act={
        agent && (
          <Button
            size="xs"
            variant={all ? "secondary" : "ghost"}
            aria-pressed={all}
            onClick={() => setAll(!all)}
          >
            All sessions
          </Button>
        )
      }
    >
      {error && <p className="py-1 text-[13px] text-destructive">{error}</p>}
      {produced && !written.length && produced.complete && (
        <p className="py-1 text-[13px] text-faint">None yet.</p>
      )}
      {produced && !produced.complete && (
        <p data-incomplete className="py-1 text-[13px] text-attention">
          Some changes were not recorded.
        </p>
      )}
      {files.slice(0, 8).map((file) => line(file))}
      {files.length > 8 && (
        <Folded title="Earlier" note={String(files.length - 8)}>
          {files.slice(8).map((file) => line(file))}
        </Folded>
      )}
      {groups.stored.length > 0 && (
        <Folded title="In Storage" note={String(groups.stored.length)}>
          {groups.stored.map(({ file, place }) => line(file, place))}
        </Folded>
      )}
    </Part>
  );
}

const inks = [
  "bg-foreground/85",
  "bg-foreground/60",
  "bg-foreground/42",
  "bg-foreground/30",
  "bg-foreground/20",
  "bg-foreground/14",
];

/** What fills its context, each part as long as it is. */
function Context({
  usage,
  harness,
  compact,
}: {
  usage: SessionUsage | null;
  harness: HarnessNow;
  compact?: () => void;
}) {
  const parts = harness.state?.context ?? [];
  // Not every harness says what fills it: then only how full it is.
  const named = parts.filter((part) => part.kind === "used");
  const used = named.length
    ? named
    : [
        {
          name: "Used",
          tokens: usage?.context_tokens ?? 0,
          kind: "used" as const,
        },
      ];
  const total =
    usage?.context_window ?? parts.reduce((sum, part) => sum + part.tokens, 0);
  const full = usage?.context_tokens ?? 0;
  if (!total) return null;
  return (
    <Part
      title="Context"
      note={`${tokenCount(full)} of ${tokenCount(total)}`}
      act={
        compact && (
          <Button variant="ghost" size="xs" onClick={compact}>
            Compact
          </Button>
        )
      }
    >
      <span
        role="meter"
        aria-label="Context used"
        aria-valuenow={Math.round((full / total) * 100)}
        className="mt-1 mb-2 flex h-2 gap-0.5 overflow-hidden rounded-full bg-foreground/7"
      >
        {used.map((part, i) => (
          <span
            key={part.name}
            title={`${part.name}: ${tokenCount(part.tokens)}`}
            style={{ width: `${(part.tokens / total) * 100}%` }}
            className={cn("h-full rounded-[1px]", inks[i % inks.length])}
          />
        ))}
      </span>
      <ul className="grid grid-cols-2 gap-x-6">
        {named.map((part, i) => (
          <li
            key={part.name}
            className="flex h-6.5 items-center gap-2 text-[12.5px] text-muted-foreground"
          >
            <span
              aria-hidden
              className={cn("size-2 rounded-[2px]", inks[i % inks.length])}
            />
            <span className="min-w-0 flex-1 truncate">{part.name}</span>
            <span className="text-faint tabular-nums">
              {tokenCount(part.tokens)}
            </span>
          </li>
        ))}
      </ul>
    </Part>
  );
}

const serverNotes: Record<HarnessServer["status"], string> = {
  connected: "",
  "needs-auth": "Signed out",
  failed: "Not answering",
  off: "Off",
  starting: "Starting",
};

function Servers({ harness }: { harness: HarnessNow }) {
  return harness.state!.servers.map((server) => (
    <Line
      key={server.name}
      mark={
        <span
          aria-hidden
          className={cn(
            "size-2 self-center rounded-full bg-foreground/20",
            server.status === "connected" && "bg-agent",
            server.status === "needs-auth" && "bg-human",
            server.status === "failed" && "bg-destructive",
          )}
        />
      }
      title={
        <span title={server.error}>
          {server.name}
          {server.error && (
            <span className="ml-2 text-[12.5px] text-faint">
              {server.error}
            </span>
          )}
        </span>
      }
      note={
        server.status === "connected"
          ? `${server.tools} tools`
          : server.error
            ? undefined
            : serverNotes[server.status]
      }
      end={
        <span className="flex items-center gap-1.5 pr-1">
          {server.status === "needs-auth" && server.can.includes("sign-in") && (
            <Button
              variant="outline"
              size="xs"
              onClick={() =>
                // Its sign-in goes on in a page of its own, where its harness has one.
                void harness
                  .change({ server: server.name, to: "sign-in" })
                  .then((now) => {
                    const url = now?.servers.find(
                      (one) => one.name === server.name,
                    )?.url;
                    if (url) void openLink(url);
                  })
              }
            >
              Sign in
            </Button>
          )}
          {server.status === "failed" && server.can.includes("again") && (
            <Button
              variant="outline"
              size="xs"
              onClick={() =>
                void harness.change({ server: server.name, to: "again" })
              }
            >
              Try again
            </Button>
          )}
          {server.can.includes("switch") && (
            <Switch
              aria-label={server.name}
              checked={server.status !== "off"}
              onCheckedChange={(on) =>
                void harness.change({
                  server: server.name,
                  to: on ? "on" : "off",
                })
              }
            />
          )}
        </span>
      }
    />
  ));
}

function Way({ way, harness }: { way: HarnessWay; harness: HarnessNow }) {
  const set = (value: string | boolean) =>
    void harness.change({ way: way.key, value });
  return (
    <label className="flex min-h-9 items-center gap-3 text-[13.5px]">
      <span className="min-w-0 flex-1 truncate" title={way.about}>
        {way.label}
      </span>
      {way.options ? (
        <NativeSelect
          size="sm"
          aria-label={way.label}
          value={String(way.value)}
          onChange={(e) => set(e.target.value)}
        >
          {Object.entries(way.options).map(([value, label]) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : (
        <Switch checked={way.value === true} onCheckedChange={set} />
      )}
    </label>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-baseline gap-3 text-[13px]">
      <dt className="w-24 shrink-0 text-faint">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  );
}

/**
 * All a session is, in one place: what it is doing and has running, what fills its context,
 * what it can call, how it works and what it does by itself. Its other views open from here.
 */
export function Overview({
  session,
  actors,
  usage,
  plan,
  goal,
  automations,
  background,
  subagents,
  openSubagent,
  delegates,
  delegatedBy,
  computer,
  produced,
  openFile,
  harness,
  invoke,
  compact,
  budget,
  takeover,
  write,
  busy,
  perform,
}: {
  session: ChatSession;
  actors: Actor[];
  usage: SessionUsage | null;
  plan: PlanStep[];
  goal?: ReactNode;
  automations?: ReactNode;
  background: ReturnType<typeof useBackgroundCommands>;
  subagents: Subagent[];
  openSubagent: (id: string) => void;
  delegates: ChatSession[];
  delegatedBy?: ReactNode;
  computer?: string;
  /** The files it wrote or changed. */
  produced?: ReactNode;
  openFile?: (path: string) => void;
  harness: HarnessNow;
  /** Puts a command in its box, ready for what goes with it. */
  invoke: (command: string) => void;
  compact?: () => void;
  budget?: ReactNode;
  takeover?: () => void;
  write: boolean;
  busy: boolean;
  perform: Perform;
}) {
  const { choose, sheet } = useFolderChoice(
    "",
    (folder) => void harness.change({ folder }),
  );
  const [writing, setWriting] = useState<string>();
  const [shown, setShown] = useState<string>();
  const state = harness.state;
  const { me } = useMe(actors);
  const owner =
    session.owner_id === me?.id
      ? "You"
      : (actors.find((a) => a.id === session.owner_id)?.name ?? "Its owner");
  const commands = background.commands ?? [];
  const running = commands.filter((one) => one.status === "running");
  const done = plan.filter((step) => step.status === "done").length;
  const off = state?.servers.filter((one) => one.status === "needs-auth") ?? [];
  const lost = state?.servers.filter((one) => one.status === "failed") ?? [];
  const on = state?.skills.filter((one) => one.on) ?? [];
  const ways = state?.ways.filter((way) => !way.near) ?? [];
  // What its harness has going on beside its work, and the folders it takes at its next start.
  const beside = state?.beside ?? [];
  const waiting =
    state?.later?.flatMap((one) => ("folder" in one ? [one.folder] : [])) ?? [];
  const nothing =
    !commands.length &&
    !beside.length &&
    !subagents.length &&
    !delegates.length &&
    !writing;
  return (
    <div className="min-h-0 flex-1 divide-y overflow-y-auto pb-6">
      {plan.length > 0 && (
        <Part title="Plan" note={`${done} of ${plan.length}`}>
          <ul>
            {plan.map((step, i) => (
              <li key={i} className="flex min-h-7.5 items-center">
                <StatusMark
                  size={15}
                  fontSize={13.5}
                  strokeWidth={2.25}
                  strike={false}
                  status={
                    step.status === "active"
                      ? "running"
                      : step.status === "done"
                        ? "done"
                        : "pending"
                  }
                  color="var(--color-foreground)"
                  doneColor="var(--color-foreground)"
                  label={step.text}
                  className="[&>span]:font-normal!"
                />
              </li>
            ))}
          </ul>
        </Part>
      )}
      {goal}
      <Part
        title="Running"
        note={running.length + beside.length + subagents.length || undefined}
        act={
          write && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setWriting(writing === undefined ? "" : undefined)}
            >
              <PlusIcon />
              Command
            </Button>
          )
        }
      >
        {writing !== undefined && (
          <form
            className="mb-1 flex gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void perform(async () => {
                setShown((await background.run(writing.trim())).id);
              }).then((ran) => ran && setWriting(undefined));
            }}
          >
            <Input
              autoFocus
              aria-label="Command"
              placeholder="bun run dev"
              value={writing}
              onChange={(e) => setWriting(e.target.value)}
              className="h-8 flex-1 font-mono text-[12.5px]"
            />
            <Button
              type="submit"
              size="sm"
              disabled={busy || !writing.trim()}
              className="h-8"
            >
              Run
            </Button>
          </form>
        )}
        {background.error && (
          <p role="alert" className="text-xs text-attention">
            {background.error}
          </p>
        )}
        {commands.map((command) => (
          <Line
            key={command.id}
            mark={<SquareTerminalIcon />}
            title={command.command}
            mono
            note={<CommandState command={command} />}
            open={shown === command.id}
            press={() =>
              setShown(shown === command.id ? undefined : command.id)
            }
            end={
              write &&
              command.status === "running" && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Stop ${command.command}`}
                  title="Stop"
                  disabled={busy}
                  onClick={() =>
                    void perform(
                      async () => void (await background.stop(command.id)),
                    )
                  }
                >
                  <SquareIcon />
                </Button>
              )
            }
          >
            <div className="mb-1.5 ml-7">
              <CommandOutput command={command} />
            </div>
          </Line>
        ))}
        {beside.map((one) => (
          <Line
            key={one.id}
            mark={<SquareTerminalIcon />}
            title={one.name}
            end={
              write && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Stop ${one.name}`}
                  title="Stop"
                  disabled={busy}
                  onClick={() => void harness.change({ stop: one.id })}
                >
                  <SquareIcon />
                </Button>
              )
            }
          />
        ))}
        {subagents.map((one) => (
          <Line
            key={one.id}
            mark={<BotIcon />}
            title={subagentName(one)}
            note={
              one.description !== subagentName(one)
                ? one.description
                : undefined
            }
            press={() => openSubagent(one.id)}
          />
        ))}
        {delegates.map((one) => {
          const agent = actors.find((a) => a.id === one.actor_id);
          return (
            <Line
              key={one.id}
              mark={
                agent ? (
                  <ActorMark
                    kind="agent"
                    name={agent.name}
                    className="size-4.5 text-[9.5px]"
                  />
                ) : (
                  <HarnessMark harness={one.harness} className="size-4.5" />
                )
              }
              title={one.title || sessionName(one, actors)}
              note={
                one.activity === "working"
                  ? "Working"
                  : one.output_at
                    ? rowTime(one.output_at)
                    : undefined
              }
              to={`/console/${one.id}`}
            />
          );
        })}
        {nothing && !background.error && (
          <p className="text-[13px] text-faint">
            Nothing besides its own work.
          </p>
        )}
      </Part>
      {produced}
      <Context usage={usage} harness={harness} compact={compact} />
      {state && holdsAny(state) && (
        <Part title="What it can use">
          {state.servers.length > 0 && (
            <Folded
              title="MCP servers"
              tone={off.length || lost.length ? "asks" : undefined}
              note={
                off.length
                  ? `${off.length} signed out`
                  : lost.length
                    ? `${lost.length} not answering`
                    : String(state.servers.length)
              }
            >
              <Servers harness={harness} />
            </Folded>
          )}
          {state.skills.length > 0 && (
            <Folded
              title="Skills"
              note={
                on.length === state.skills.length
                  ? String(on.length)
                  : `${on.length} of ${state.skills.length}`
              }
            >
              {state.skills.map((skill) => (
                <Line
                  key={skill.name}
                  title={
                    <>
                      {skill.name}
                      <span className="ml-2 text-[12.5px] text-faint">
                        {skill.about}
                      </span>
                    </>
                  }
                  press={
                    skill.on && write
                      ? () =>
                          invoke(
                            `${session.harness === "codex" ? "$" : session.harness === "pi" ? "/skill:" : "/"}${skill.name} `,
                          )
                      : undefined
                  }
                  end={
                    !skill.fixed && (
                      <Switch
                        aria-label={skill.name}
                        checked={skill.on}
                        onCheckedChange={(to) =>
                          void harness.change({ skill: skill.name, on: to })
                        }
                      />
                    )
                  }
                />
              ))}
            </Folded>
          )}
          {state.agents.length > 0 && (
            <Folded title="Subagents" note={String(state.agents.length)}>
              {state.agents.map((one) => (
                <Line
                  key={one.name}
                  title={
                    <>
                      {one.name}
                      <span className="ml-2 text-[12.5px] text-faint">
                        {one.about}
                      </span>
                    </>
                  }
                />
              ))}
            </Folded>
          )}
          {state.memory.length > 0 && (
            <Folded title="Instructions" note={String(state.memory.length)}>
              {state.memory.map((file) => {
                // One of the session's folder opens, by its path from there.
                const inside = pathInFolder(session.workspace, file.path);
                return (
                  <Line
                    key={file.path}
                    mono
                    title={file.path}
                    note={
                      file.tokens === undefined
                        ? undefined
                        : tokenCount(file.tokens)
                    }
                    press={
                      openFile && inside !== undefined
                        ? () => openFile(inside)
                        : undefined
                    }
                  />
                );
              })}
            </Folded>
          )}
          {state.hooks.length > 0 && (
            <Folded title="Hooks" note={String(state.hooks.length)}>
              {state.hooks.map((hook) => (
                <Line
                  key={hook.when + hook.command}
                  mono
                  title={hook.command}
                  note={hook.when}
                />
              ))}
            </Folded>
          )}
        </Part>
      )}
      {ways.length > 0 && (
        <Part title="How it works">
          {ways.map((way) => (
            <Way key={way.key} way={way} harness={harness} />
          ))}
        </Part>
      )}
      {automations}
      <Part title="Session">
        <dl>
          <Fact label="Harness">
            {harnessLabels[session.harness]}
            {state && ` ${state.version}`}
          </Fact>
          <Fact label="Folder">
            {session.workspace}
            {state?.folders?.map((folder) => (
              <span key={folder} className="block">
                {folder}
              </span>
            ))}
            {waiting.map((folder) => (
              <span key={folder} className="block text-faint">
                {folder}, from its next start
              </span>
            ))}
            {state?.folders && write && (
              <button
                type="button"
                onClick={choose}
                className="block text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Add another
              </button>
            )}
          </Fact>
          {computer && <Fact label="Computer">{computer}</Fact>}
          <Fact label="Started by">
            {delegatedBy ??
              (session.created || session.origin === "owned"
                ? "ZeroLux"
                : `${owner}, then hired`)}
          </Fact>
          {usage?.total_tokens != null && (
            <Fact label="Used">
              {tokenCount(usage.total_tokens)} tokens
              {usage.cost_usd != null && `, ${usdCost(usage.cost_usd)}`}
            </Fact>
          )}
          {budget && <Fact label="Budget">{budget}</Fact>}
        </dl>
        {sheet}
        {takeover && (
          <Button
            variant="outline"
            size="sm"
            className="mt-2 self-start"
            onClick={takeover}
          >
            Take over
          </Button>
        )}
      </Part>
    </div>
  );
}
