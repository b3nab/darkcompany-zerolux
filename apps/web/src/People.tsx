import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { BotIcon, UserPlusIcon, XIcon } from "lucide-react";
import { cn } from "cn";
import { memberTone, requestLine } from "@zerolux/chat";
import type { Chat, Perform } from "@zerolux/chat";
import { useSpokenSessions } from "./session-output";
import { activeActors } from "./api";
import type { Actor, Workspace } from "./api";
import { useMe } from "./AuthGate";
import { InvitePeople } from "./Invite";
import { LG, useMedia } from "./media";
import { PageHead } from "./panes";
import RubberSegment from "./bits/RubberSegment";
import { Timeline } from "./Timeline";
import { agentPresence } from "./presence";
import { AgentProfile } from "./Team";
import type { LampState } from "@/components/lamp";
import { ActorMark, Eyebrow } from "@/components/presence";
import { Fact, Facts, Mark, ProfileHead } from "@/components/profile";
import { SidePanel } from "@/components/side-panel";
import { Button, buttonVariants } from "@/components/ui/button";

const dots: Record<string, string> = {
  on: "bg-success",
  working: "bg-agent",
  asks: "bg-attention",
  failed: "bg-destructive",
};

/** The people and their agents, and what each does now; one chosen, its own page beside them. */
export function People({
  workspace,
  chat,
  busy,
  perform,
}: {
  workspace: Workspace;
  chat: Chat;
  busy: boolean;
  perform: Perform;
}) {
  const [params, setParams] = useSearchParams();
  const activity = params.get("view") === "activity";
  const actors = activeActors(workspace.actors);
  const people = actors.filter((a) => a.kind === "human");
  const owner = people.find((a) => !a.invited_by) ?? people[0];
  const { me, owner: owns } = useMe(actors);
  const wide = useMedia(LG);
  const selected = actors.find((a) => a.id === params.get("actor"));
  const select = (actor?: Actor) =>
    setParams(
      {
        ...(activity && { view: "activity" }),
        ...(actor && { actor: actor.id }),
      },
      { replace: true },
    );
  const inviting = params.has("invite");
  const spoken = useSpokenSessions(chat.sessions);
  const agentsOf = (person: Actor) =>
    actors.filter((a) => a.owner_id === person.id);
  const state = (actor: Actor) => memberTone(actor, owner?.id, chat);
  /** What an agent does: what it asks, what it works on, or what it did last. */
  const doing = (agent: Actor): { text: string; tone?: string } => {
    const mine = spoken
      .filter((s) => s.actor_id === agent.id && !s.archived_at)
      .sort(
        (a, b) => (b.output_at ?? b.created_at) - (a.output_at ?? a.created_at),
      );
    const asks = chat.approvals.find(
      (a) => a.status === "pending" && mine.some((s) => s.id === a.session_id),
    );
    if (asks) return { text: requestLine(asks), tone: "asks" };
    const now = mine.find((s) => s.activity === "working");
    if (now) return { text: now.title, tone: "working" };
    return { text: mine[0]?.title ?? "Nothing yet" };
  };
  const row = (
    actor: Actor,
    line: ReactNode,
    end?: ReactNode,
    under?: boolean,
  ) => {
    const tone = state(actor);
    return (
      <button
        type="button"
        aria-pressed={selected?.id === actor.id}
        onClick={() => select(selected?.id === actor.id ? undefined : actor)}
        className="flex h-12 w-full items-center rounded-lg text-left transition-colors hover:bg-accent aria-pressed:bg-accent"
      >
        <span
          className={cn(
            "flex w-60 shrink-0 items-center gap-3 pl-5 max-md:w-44",
            under && "pl-10",
          )}
        >
          <span className="relative shrink-0">
            <ActorMark
              kind={actor.kind}
              name={actor.name}
              className="size-6.5 text-[11.5px]"
            />
            <span
              aria-hidden
              className={cn(
                "absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-faint/60 ring-2 ring-background",
                dots[tone],
              )}
            />
          </span>
          <span
            className={cn("truncate text-[14px]", !under && "font-semibold")}
          >
            {actor.name}
          </span>
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate pl-7 text-[13.5px] text-muted-foreground",
            tone === "asks" && under && "text-attention",
            tone === "working" && under && "text-foreground",
          )}
        >
          {line}
        </span>
        <span className="shrink-0 pr-5 pl-3 text-[12.5px] text-faint max-sm:hidden">
          {end}
        </span>
      </button>
    );
  };
  const list = (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <PageHead
        title="People"
        column="max-w-4xl"
        beside={
          <span className="mr-1.5 ml-1 flex">
            <RubberSegment
              aria-label="View"
              size="sm"
              radius={7}
              inset={2}
              items={[
                { value: "people", label: "People" },
                { value: "activity", label: "Activity" },
              ]}
              value={activity ? "activity" : "people"}
              onChange={(next) =>
                setParams(next === "activity" ? { view: "activity" } : {}, {
                  replace: true,
                })
              }
              trackColor="color-mix(in oklab, var(--color-foreground) 7%, transparent)"
              thumbColor="var(--color-background)"
              textColor="var(--color-foreground)"
              activeTextColor="var(--color-foreground)"
              className="shadow-none!"
            />
          </span>
        }
      >
        {owns && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setParams({ invite: "" }, { replace: true })}
            >
              <UserPlusIcon />
              <span className="max-sm:hidden">Invite</span>
            </Button>
            <Link to="/org/hire" className={buttonVariants({ size: "sm" })}>
              <BotIcon />
              <span className="max-sm:hidden">New agent</span>
            </Link>
          </>
        )}
      </PageHead>
      <InvitePeople
        open={inviting}
        close={() => setParams({}, { replace: true })}
        busy={busy}
        perform={perform}
      />
      {activity ? (
        <Timeline chat={chat} actors={actors} open={select} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-4xl px-3 pt-4 pb-12">
            {people.map((person) => (
              <section
                key={person.id}
                aria-label={person.name}
                className="relative mb-4"
              >
                {row(
                  person,
                  person.id === owner?.id ? "Owner" : "Member",
                  person.id === me?.id
                    ? "You"
                    : state(person) === "on"
                      ? "In"
                      : "Away",
                )}
                {agentsOf(person).length > 0 && (
                  <div>
                    {agentsOf(person).map((agent) => {
                      const now = doing(agent);
                      return (
                        <div key={agent.id}>
                          {row(
                            agent,
                            now.text,
                            now.tone
                              ? agentPresence(agent.id, chat).label
                              : undefined,
                            true,
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
  if (!selected) return list;
  return (
    <SidePanel
      id="person"
      wide={wide}
      size={360}
      min={300}
      max={520}
      panel={
        <aside
          aria-label={`${selected.name}'s profile`}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-card"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close"
            onClick={() => select()}
            className="absolute top-2 right-2 z-10"
          >
            <XIcon />
          </Button>
          {selected.kind === "human" ? (
            <PersonProfile
              person={selected}
              isOwner={selected.id === owner?.id}
              agents={agentsOf(selected)}
              state={state}
              presence={(a) => agentPresence(a.id, chat).label}
              select={select}
            />
          ) : (
            <AgentProfile
              key={selected.id}
              agent={selected}
              workspace={workspace}
              chat={chat}
              busy={busy}
              perform={perform}
            />
          )}
        </aside>
      }
    >
      {list}
    </SidePanel>
  );
}

function PersonProfile({
  person,
  isOwner,
  agents,
  state,
  presence,
  select,
}: {
  person: Actor;
  isOwner: boolean;
  agents: Actor[];
  state: (actor: Actor) => LampState;
  presence: (agent: Actor) => string | undefined;
  select: (actor: Actor) => void;
}) {
  return (
    <>
      <ProfileHead
        actor={person}
        state={state(person)}
        role={isOwner ? "Owner" : "Person"}
        status={state(person) === "on" ? "Online" : "Offline"}
      />
      <section className="flex flex-col gap-2.5 border-b px-5 py-4">
        <Facts>
          <Fact label="Agents">{agents.length}</Fact>
        </Facts>
      </section>
      <section className="flex flex-col gap-1 px-5 py-4">
        <Eyebrow className="mb-1.5">Agents · {agents.length}</Eyebrow>
        {agents.map((agent) => (
          <button
            key={agent.id}
            type="button"
            onClick={() => select(agent)}
            className="-mx-2 flex items-center gap-2.5 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-accent"
          >
            <Mark actor={agent} state={state(agent)} className="size-6" />
            <span className="truncate text-[13.5px]">{agent.name}</span>
            <span className="ml-auto truncate text-xs text-faint">
              {presence(agent)}
            </span>
          </button>
        ))}
        {agents.length === 0 && (
          <p className="text-sm text-muted-foreground">No agents yet.</p>
        )}
        {/* TODO: kernel: each agent's monthly spend against its budget, one meter per agent here. */}
      </section>
    </>
  );
}
