import { useState } from "react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { BotIcon, UserPlusIcon, XIcon } from "lucide-react";
import { cn } from "cn";
import { memberTone, requestLine } from "@zerolux/chat";
import type { Chat, Perform } from "@zerolux/chat";
import { activeActors } from "./api";
import type { Actor, Workspace } from "./api";
import { useMe } from "./AuthGate";
import { InvitePeople } from "./Invite";
import { LG, useMedia } from "./media";
import { PersonProfile, Shift } from "./Org";
import { PageHead } from "./panes";
import { agentPresence } from "./presence";
import { AgentProfile } from "./Team";
import { ActorMark } from "@/components/presence";
import { SidePanel } from "@/components/side-panel";
import { Button, buttonVariants } from "@/components/ui/button";

const views = { now: "Now", shift: "Shift" } as const;
type View = keyof typeof views;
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
  const [view, setView] = useState<View>("now");
  const actors = activeActors(workspace.actors);
  const people = actors.filter((a) => a.kind === "human");
  const owner = people.find((a) => !a.invited_by) ?? people[0];
  const { me, owner: owns } = useMe(actors);
  const wide = useMedia(LG);
  const selected = actors.find((a) => a.id === params.get("actor"));
  const select = (actor?: Actor) =>
    setParams(actor ? { actor: actor.id } : {}, { replace: true });
  const inviting = params.has("invite");
  const agentsOf = (person: Actor) =>
    actors.filter((a) => a.owner_id === person.id);
  const state = (actor: Actor) => memberTone(actor, owner?.id, chat);
  /** What an agent does: what it asks, what it works on, or what it did last. */
  const doing = (agent: Actor): { text: string; tone?: string } => {
    const mine = chat.sessions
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
        className={cn(
          "flex w-full items-center gap-3 rounded-lg px-3 text-left transition-colors hover:bg-accent aria-pressed:bg-accent",
          under ? "h-12" : "h-14",
        )}
      >
        <span className="relative shrink-0">
          <ActorMark
            kind={actor.kind}
            name={actor.name}
            className={under ? "size-7 text-[11px]" : "size-9 text-[13px]"}
          />
          <span
            aria-hidden
            className={cn(
              "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-faint/50 ring-2 ring-background",
              dots[tone],
            )}
          />
        </span>
        <span className="flex min-w-0 flex-1 items-baseline gap-3">
          <span
            className={cn(
              "shrink-0",
              under
                ? "w-20 truncate font-mono text-[13.5px]"
                : "text-[15px] font-semibold",
            )}
          >
            {actor.name}
          </span>
          <span
            className={cn(
              "min-w-0 truncate text-[13.5px] text-muted-foreground",
              tone === "asks" && under && "text-attention",
            )}
          >
            {line}
          </span>
        </span>
        <span className="shrink-0 text-[12.5px] text-faint">{end}</span>
      </button>
    );
  };
  const list = (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHead title="People">
        <div
          role="group"
          aria-label="View"
          className="flex rounded-md bg-accent p-0.5"
        >
          {(Object.keys(views) as View[]).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => setView(id)}
              className="h-6.5 rounded-[5px] px-3 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
            >
              {views[id]}
            </button>
          ))}
        </div>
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
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-12">
        <div className="mx-auto max-w-3xl">
          {view === "shift" ? (
            <Shift
              people={people}
              agentsOf={agentsOf}
              selected={selected}
              select={select}
            />
          ) : (
            people.map((person) => (
              <section
                key={person.id}
                aria-label={person.name}
                className="mb-5"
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
                  <div className="ml-7 border-l pl-3">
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
            ))
          )}
        </div>
      </div>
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
