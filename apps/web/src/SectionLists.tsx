import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";
import { PhoneIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import {
  agentRows,
  ago,
  harnessLabels,
  memberTone,
  requestLine,
  runningNow,
  sessionName,
  useMeetings,
} from "@zerolux/chat";
import type { AgentRow, Chat, Perform, Place } from "@zerolux/chat";
import { activeActors } from "./api";
import type { Actor, Workspace } from "./api";
import { Lamp } from "@/components/lamp";
import { ActorMark } from "@/components/presence";
import { Button, buttonVariants } from "@/components/ui/button";

/** The web address of something a list names. */
export const placeOf = (place: Place) =>
  "chat" in place ? `/chats/${place.chat}` : `/console/${place.session}`;

const rowLook =
  "flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-accent aria-[current=page]:bg-accent";
const add =
  "grid size-7 place-items-center rounded-sm text-faint transition-colors hover:bg-accent hover:text-foreground [&>svg]:size-4";

/** A section's list in the first column: its name, its one action, then its rows. */
function List({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between px-4 pt-4 pb-3">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {action}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
        {children}
      </div>
    </section>
  );
}

/** A group of rows, by its name; nothing for a group with no row. */
function Group({
  name,
  count,
  children,
}: {
  name: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <>
      <h3 className="flex items-center justify-between px-2 pt-3 pb-1 font-mono text-[11px] tracking-wide text-faint uppercase">
        {name}
        {count !== undefined && <span>{count}</span>}
      </h3>
      {children}
    </>
  );
}

const Empty = ({ children }: { children: string }) => (
  <p className="px-2 py-2 text-sm text-faint">{children}</p>
);

/** A row of two lines that opens something, with what stands at its end. */
function Row({
  to,
  mark,
  title,
  line,
  mono,
  end,
}: {
  to: string;
  mark?: ReactNode;
  title: string;
  line?: string;
  /** An agent's name, written as agents' names are. */
  mono?: boolean;
  end?: ReactNode;
}) {
  // An address that says more than its page is one row among those of the page.
  const Open = to.includes("?") ? Link : NavLink;
  return (
    <Open to={to} className={rowLook}>
      {mark}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={
            mono ? "truncate font-mono text-[13px]" : "truncate text-sm"
          }
        >
          {title}
        </span>
        {line && (
          <span className="truncate text-xs text-muted-foreground">{line}</span>
        )}
      </span>
      {end}
    </Open>
  );
}

const when = (at?: number) =>
  at ? (
    <span className="shrink-0 font-mono text-[11px] text-faint">{ago(at)}</span>
  ) : undefined;

/** A working agent opens at its oldest request or active session. */
export function AgentsList({
  chat,
  actors,
  me,
  busy,
  perform,
}: {
  chat: Chat;
  actors: Actor[];
  me: Actor;
  busy: boolean;
  perform: Perform;
}) {
  const rows = agentRows(chat, actors, me.id);
  const agent = (row: AgentRow) => (
    <div key={row.actor.id} className="flex flex-col">
      <Row
        to={
          // One's own agent by its thread; another's by the session it shares, or its page.
          row.actor.owner_id === me.id
            ? `/agents/${row.actor.id}${row.opens ? `?session=${row.opens}` : ""}`
            : row.opens
              ? `/console/${row.opens}`
              : `/org?actor=${row.actor.id}`
        }
        mark={
          <ActorMark
            kind="agent"
            name={row.actor.name}
            id={row.actor.id}
            className="size-8 text-xs"
          />
        }
        title={row.actor.name}
        line={row.line}
        mono
        end={<Lamp kind="agent" state={row.tone} className="size-1.5" />}
      />
      {row.asks.map((ask, index) => (
        <div key={ask.id} className="mb-1 ml-11 flex flex-col gap-1 pr-2">
          {index > 0 && (
            <span className="text-xs text-muted-foreground">
              {requestLine(ask)}
            </span>
          )}
          <div className="flex items-center gap-1.5">
            {ask.kind === "permission" ? (
              (["allow", "deny"] as const).map((decision) => (
                <Button
                  key={decision}
                  size="xs"
                  variant={decision === "deny" ? "outline" : "default"}
                  disabled={busy}
                  onClick={() =>
                    void perform(() => chat.decide(ask.id, decision))
                  }
                >
                  {decision === "deny" ? "Deny" : "Allow"}
                </Button>
              ))
            ) : (
              <Link
                to={
                  ask.conversation_id
                    ? `/chats/${ask.conversation_id}`
                    : `/console/${ask.session_id}`
                }
                className={buttonVariants({ size: "xs", variant: "outline" })}
              >
                Answer…
              </Link>
            )}
          </div>
        </div>
      ))}
    </div>
  );
  return (
    <List
      title="Agents"
      action={
        <Link to="/org/hire" aria-label="Hire an agent" className={add}>
          <PlusIcon />
        </Link>
      }
    >
      {rows.working.length > 0 && (
        <Group name="Working" count={rows.working.length}>
          {rows.working.map(agent)}
        </Group>
      )}
      {rows.idle.length > 0 && (
        <Group name="Idle" count={rows.idle.length}>
          {rows.idle.map(agent)}
        </Group>
      )}
      {!rows.working.length && !rows.idle.length && (
        <Link to="/org/hire" className={rowLook}>
          <UserPlusIcon className="size-4 text-faint" />
          <span className="text-sm text-muted-foreground">Hire an agent</span>
        </Link>
      )}
    </List>
  );
}

/** The home's list of running sessions and live meetings. */
export function TonightList({
  title,
  chat,
  actors,
  meetings,
}: {
  title: string;
  chat: Chat;
  actors: Actor[];
  /** Whether the kernel has meetings. */
  meetings: boolean;
}) {
  const running = runningNow(chat);
  const live = useMeetings(meetings).meetings;
  const who = (item: { actorId: string | null; sessionId: string }) => {
    const session = chat.sessions.find((s) => s.id === item.sessionId);
    return session
      ? sessionName(session, actors)
      : (actors.find((a) => a.id === item.actorId)?.name ?? "unknown");
  };
  const mark = (item: { actorId: string | null; sessionId: string }) => (
    <ActorMark
      kind={item.actorId ? "agent" : "human"}
      name={who(item)}
      id={item.actorId ?? undefined}
      className="size-8 text-xs"
    />
  );
  return (
    <List title={title}>
      <Group name="Working" count={running.length}>
        {running.map((run) => (
          <Row
            key={run.key}
            to={placeOf(run.place)}
            mark={mark(run)}
            title={who(run)}
            line={run.what}
            mono={!!run.actorId}
            end={<Lamp kind="agent" state="working" className="size-1.5" />}
          />
        ))}
        {running.length === 0 && <Empty>No agent is working</Empty>}
      </Group>
      {live.length > 0 && (
        <Group name="Live" count={live.length}>
          {live.map((meeting) => (
            <Row
              key={meeting.id}
              to={`/meetings?room=${meeting.id}`}
              mark={<PhoneIcon className="mx-2 size-4 text-human" />}
              title={meeting.title}
              line={`${meeting.participants.length} in the room`}
              end={when(meeting.started_at)}
            />
          ))}
        </Group>
      )}
    </List>
  );
}

/** The meetings going on, each joined from its row; the page starts a new one. */
export function MeetingsList({ meetings }: { meetings: boolean }) {
  const live = useMeetings(meetings).meetings;
  return (
    <List
      title="Meetings"
      action={
        <Link to="/meetings" aria-label="Start a meeting" className={add}>
          <PlusIcon />
        </Link>
      }
    >
      <Group name="Live now" count={live.length}>
        {live.map((meeting) => (
          <Row
            key={meeting.id}
            to={`/meetings?room=${meeting.id}`}
            mark={<PhoneIcon className="mx-2 size-4 text-human" />}
            title={meeting.title}
            line={`${meeting.participants.length} in the room`}
            end={when(meeting.started_at)}
          />
        ))}
        {live.length === 0 && (
          <Empty>
            {meetings ? "No live meetings" : "Meetings unavailable"}
          </Empty>
        )}
      </Group>
    </List>
  );
}

/** The organization: its people, then every agent with whose it is and what it runs on. */
export function OrgList({
  workspace,
  chat,
}: {
  workspace: Workspace;
  chat: Chat;
}) {
  const actors = activeActors(workspace.actors);
  const people = actors.filter((a) => a.kind === "human");
  const agents = actors.filter((a) => a.kind === "agent");
  const owner = people.find((a) => !a.invited_by) ?? people[0];
  return (
    <List
      title="Org"
      action={
        <Link to="/org/hire" aria-label="Hire an agent" className={add}>
          <PlusIcon />
        </Link>
      }
    >
      <Group name="People" count={people.length}>
        {people.map((person) => (
          <Row
            key={person.id}
            to={`/org?actor=${person.id}`}
            mark={
              <ActorMark
                kind="human"
                name={person.name}
                className="size-8 text-xs"
              />
            }
            title={person.name}
            line={person.id === owner?.id ? "Owner" : "Member"}
            end={
              <Lamp
                kind="human"
                state={memberTone(person, owner?.id, chat.sessions)}
                className="size-1.5"
              />
            }
          />
        ))}
      </Group>
      <Group name="Agents" count={agents.length}>
        {agents.map((agent) => (
          <Row
            key={agent.id}
            to={`/org?actor=${agent.id}`}
            mark={
              <ActorMark
                kind="agent"
                name={agent.name}
                id={agent.id}
                className="size-8 text-xs"
              />
            }
            title={agent.name}
            line={[
              actors.find((a) => a.id === agent.owner_id)?.name,
              agent.harness && harnessLabels[agent.harness],
            ]
              .filter(Boolean)
              .join(" · ")}
            mono
            end={
              <Lamp
                kind="agent"
                state={memberTone(agent, owner?.id, chat.sessions)}
                className="size-1.5"
              />
            }
          />
        ))}
        {agents.length === 0 && (
          <Link to="/org/hire" className={rowLook}>
            <UserPlusIcon className="size-4 text-faint" />
            <span className="text-sm text-muted-foreground">Hire an agent</span>
          </Link>
        )}
      </Group>
    </List>
  );
}
