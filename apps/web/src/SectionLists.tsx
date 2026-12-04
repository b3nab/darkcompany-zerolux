import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";
import { PhoneIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import {
  agentRows,
  ago,
  harnessLabels,
  memberTone,
  needsYou,
  runningNow,
  sessionName,
  useMeetings,
} from "@zerolux/chat";
import type { AgentRow, Chat, Need, Perform, Place } from "@zerolux/chat";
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

/**
 * What waits for you, decided where it is listed: a permission allowed or denied in place; a
 * question, a form or a stuck session opened where it is answered.
 */
function NeedActions({
  need,
  chat,
  busy,
  perform,
}: {
  need: Need;
  chat: Chat;
  busy: boolean;
  perform: Perform;
}) {
  return (
    <div className="mb-1 ml-11 flex items-center gap-1.5 pr-2">
      {need.approvalId && need.approvalKind === "permission" ? (
        (["allow", "deny"] as const).map((decision) => (
          <Button
            key={decision}
            size="xs"
            variant={decision === "deny" ? "outline" : "default"}
            disabled={busy}
            onClick={() =>
              void perform(() => chat.decide(need.approvalId!, decision))
            }
          >
            {decision === "deny" ? "Deny" : "Allow"}
          </Button>
        ))
      ) : (
        <Link
          to={placeOf(need.place)}
          className={buttonVariants({ size: "xs", variant: "outline" })}
        >
          {need.approvalId ? "Answer…" : "Review"}
        </Link>
      )}
    </div>
  );
}

/**
 * The Agents list: those with something waiting for you first, each request decided there;
 * then those at work, then the rest. A row opens one's own agent's thread, at the session it
 * asks or works in, else where the thread goes on.
 */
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
    <Row
      key={row.actor.id}
      to={
        // One's own agent by its thread; another's by the session it shares, or its page.
        row.actor.owner_id === me.id
          ? `/agents/${row.actor.id}${row.opens ? `?session=${row.opens}` : ""}`
          : row.opens
            ? `/console/${row.opens}`
            : `/team/${row.actor.id}`
      }
      mark={
        <ActorMark
          kind="agent"
          name={row.actor.name}
          className="size-8 text-xs"
        />
      }
      title={row.actor.name}
      line={row.line}
      mono
      end={
        <>
          {row.needs.length > 1 && (
            <span className="grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 font-mono text-[10px] font-medium text-primary-foreground tabular-nums">
              {row.needs.length}
            </span>
          )}
          <Lamp kind="agent" state={row.tone} className="size-1.5" />
        </>
      }
    />
  );
  const waiting = rows.needs.length + rows.others.length;
  const none = !waiting && rows.working.length === 0 && rows.idle.length === 0;
  return (
    <List
      title="Agents"
      action={
        <Link to="/team/hire" aria-label="Hire an agent" className={add}>
          <PlusIcon />
        </Link>
      }
    >
      {waiting > 0 && (
        <Group name="Needs you" count={waiting}>
          {rows.needs.map((row) => (
            <div key={row.actor.id} className="flex flex-col">
              {agent(row)}
              {row.needs.map((need) => (
                <NeedActions
                  key={need.key}
                  need={need}
                  chat={chat}
                  busy={busy}
                  perform={perform}
                />
              ))}
            </div>
          ))}
          {/* What your own sessions ask, which work for no agent. */}
          {rows.others.map((need) => {
            const session = chat.sessions.find((s) => s.id === need.sessionId);
            return (
              <div key={need.key} className="flex flex-col">
                <Row
                  to={placeOf(need.place)}
                  mark={
                    <ActorMark
                      kind="human"
                      name={me.name}
                      className="size-8 text-xs"
                    />
                  }
                  title={session ? sessionName(session, actors) : need.kind}
                  line={need.title}
                  end={when(need.since)}
                />
                <NeedActions
                  need={need}
                  chat={chat}
                  busy={busy}
                  perform={perform}
                />
              </div>
            );
          })}
        </Group>
      )}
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
      {none && (
        <Link to="/team/hire" className={rowLook}>
          <UserPlusIcon className="size-4 text-faint" />
          <span className="text-sm text-muted-foreground">Hire an agent</span>
        </Link>
      )}
    </List>
  );
}

/** The home's list: what waits for you, what works now, and the meetings going on. */
export function TonightList({
  title,
  chat,
  actors,
  me,
  meetings,
}: {
  title: string;
  chat: Chat;
  actors: Actor[];
  me: Actor;
  /** Whether the kernel has meetings. */
  meetings: boolean;
}) {
  const needs = needsYou(chat, me.id);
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
      className="size-8 text-xs"
    />
  );
  return (
    <List title={title}>
      <Group name="Needs you" count={needs.length}>
        {needs.map((need) => (
          <Row
            key={need.key}
            to={placeOf(need.place)}
            mark={mark(need)}
            title={who(need)}
            line={need.title}
            mono={!!need.actorId}
            end={when(need.since)}
          />
        ))}
        {needs.length === 0 && <Empty>Nothing needs you</Empty>}
      </Group>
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

/** The team: its people, then every agent with whose it is and what it runs on. */
export function TeamList({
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
      title="Team"
      action={
        <Link to="/team/hire" aria-label="Hire an agent" className={add}>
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
            to={`/team/${agent.id}`}
            mark={
              <ActorMark
                kind="agent"
                name={agent.name}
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
          <Link to="/team/hire" className={rowLook}>
            <UserPlusIcon className="size-4 text-faint" />
            <span className="text-sm text-muted-foreground">Hire an agent</span>
          </Link>
        )}
      </Group>
    </List>
  );
}

/** The organization's people, each with how many agents work for them. */
export function OrgList({ workspace }: { workspace: Workspace }) {
  const actors = activeActors(workspace.actors);
  const people = actors.filter((a) => a.kind === "human");
  return (
    <List title="Org">
      {people.map((person) => {
        const agents = actors.filter((a) => a.owner_id === person.id).length;
        return (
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
            line={agents === 1 ? "1 agent" : `${agents} agents`}
          />
        );
      })}
    </List>
  );
}
