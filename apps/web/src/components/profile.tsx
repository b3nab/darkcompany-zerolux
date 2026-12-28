import { cn } from "cn";
import { creationDateLabel, harnessLabels, harnessMarks } from "@zerolux/chat";
import type { Actor, ChatSession, Harness } from "@zerolux/chat";
import { Lamp } from "@/components/lamp";
import type { LampState } from "@/components/lamp";
import { ActorMark } from "@/components/presence";

/** What a member is: a person, or an agent by its harness. */
export const memberRole = (actor: Actor) =>
  actor.kind === "human"
    ? "Person"
    : actor.harness
      ? harnessLabels[actor.harness]
      : "Agent";

/** A member's mark with its light in the corner. */
export function Mark({
  actor,
  state,
  className,
}: {
  actor: Actor;
  state: LampState;
  className?: string;
}) {
  return (
    <span className="relative shrink-0">
      <ActorMark kind={actor.kind} name={actor.name} className={className} />
      <Lamp
        kind={actor.kind}
        state={state}
        className="absolute -right-0.5 -bottom-0.5 size-1.5 outline-2 outline-card"
      />
    </span>
  );
}

/** A harness by its initials, where no agent stands for the session. */
/** Each harness by its own sign, in the ink around it. */
const glyphs: Record<Harness, React.ReactNode> = {
  // Rays from a center.
  "claude-code": (
    <g strokeWidth={2.1}>
      <path d="M12 3v6M12 15v6M3 12h6M15 12h6M5.6 5.6l4.2 4.2M14.2 14.2l4.2 4.2M18.4 5.6l-4.2 4.2M9.8 14.2l-4.2 4.2" />
    </g>
  ),
  // A prompt in a ring.
  codex: (
    <g strokeWidth={2}>
      <path d="M8.2 4.1a4.6 4.6 0 0 1 7.6 0 4.6 4.6 0 0 1 4.6 6.1 4.6 4.6 0 0 1-1.2 7.4 4.6 4.6 0 0 1-7.2 2.6 4.6 4.6 0 0 1-7.2-2.6 4.6 4.6 0 0 1-1.2-7.4 4.6 4.6 0 0 1 4.6-6.1Z" />
      <path d="m8.8 9.6 2.6 2.4-2.6 2.4M13 14.6h2.8" />
    </g>
  ),
  pi: (
    <g strokeWidth={2.4}>
      <path d="M4.5 8.2c.6-1.6 1.6-2.2 3.2-2.2h11.8M9.2 6v12.4M15.6 6v9.4c0 2 .9 3 3 3" />
    </g>
  ),
};
export function HarnessMark({
  harness,
  className,
}: {
  harness: Harness;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center",
        className,
      )}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-[74%]"
      >
        {glyphs[harness]}
      </svg>
    </span>
  );
}

/** A session's mark: its agent's, or its harness's when it has none, with its light. */
export function SessionMark({
  session,
  actors,
  state,
  className,
}: {
  session: ChatSession;
  actors: Actor[];
  state: LampState;
  className?: string;
}) {
  const agent = actors.find((a) => a.id === session.actor_id);
  if (agent) return <Mark actor={agent} state={state} className={className} />;
  return (
    <span className="relative shrink-0">
      <HarnessMark harness={session.harness} className={className} />
      <Lamp
        kind="agent"
        state={state}
        className="absolute -right-0.5 -bottom-0.5 size-1.5 outline-2 outline-card"
      />
    </span>
  );
}

/** The top of a member's profile: who they are, their state if any, and what can be done. */
export function ProfileHead({
  actor,
  state,
  role,
  status,
  children,
}: {
  actor: Actor;
  state: LampState;
  role: string;
  status?: string;
  children?: React.ReactNode;
}) {
  const human = actor.kind === "human";
  return (
    <header className="flex flex-col items-start gap-3 border-b px-5 pt-5.5 pb-4.5">
      <Mark actor={actor} state={state} className="size-14 text-lg" />
      <div className="flex flex-col gap-1">
        <h2
          className={cn(
            "text-xl font-medium tracking-tight",
            !human && "font-mono text-agent-foreground",
          )}
        >
          {actor.name}
        </h2>
        <p className="text-sm text-muted-foreground">{role}</p>
        <p className="text-xs text-faint">{creationDateLabel(actor)}</p>
      </div>
      {status && (
        <span
          data-state={state}
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Lamp kind={actor.kind} state={state} />
          {status}
        </span>
      )}
      {children && <div className="flex flex-wrap gap-1.5">{children}</div>}
    </header>
  );
}

/** Facts about a member, each label beside its value. */
export function Facts({ children }: { children: React.ReactNode }) {
  return (
    <dl className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-sm">
      {children}
    </dl>
  );
}

export function Fact({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <dt className="text-faint">{label}</dt>
      <dd className={cn("min-w-0", className)}>{children}</dd>
    </>
  );
}
