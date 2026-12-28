import { useMemo } from "react";
import { Link } from "react-router";
import { SquareIcon } from "lucide-react";
import {
  currentStep,
  sessionBlocks,
  sessionName,
  spanLabel,
  useSessionEvents,
  useSessionLive,
} from "@zerolux/chat";
import type { Chat, ChatSession, Perform } from "@zerolux/chat";
import type { Actor } from "./api";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { Working } from "@/components/working";
import { Button } from "@/components/ui/button";

/** A session at work, as it goes: what it says or prints now, and since when. */
export function LiveTile({
  session,
  chat,
  actors,
  perform,
  beside,
}: {
  session: ChatSession;
  chat: Chat;
  actors: Actor[];
  perform: Perform;
  beside: (path: string) => void;
}) {
  const { events } = useSessionEvents(
    session.id,
    chat.outputs[session.id]?.end,
  );
  const blocks = useMemo(() => sessionBlocks(events), [events]);
  const live = useSessionLive(session.id, chat.live, events);
  const agent = actors.find((a) => a.id === session.actor_id);
  const now = live.at(-1);
  const began = blocks.findLast((b) => b.kind === "input")?.time;
  const words = now?.text.trim();
  const printed = now?.kind === "output";
  const step = currentStep(blocks);
  const path = `/console/${session.id}`;
  return (
    <div className="group/tile relative">
      <Link
        to={path}
        onClick={(event) => {
          if (!event.altKey) return;
          event.preventDefault();
          beside(path);
        }}
        className="flex h-36 flex-col gap-2 rounded-2xl bg-card p-3.5 ring-1 ring-border transition-[box-shadow,transform] duration-150 hover:shadow-[0_8px_24px_-12px_rgb(0_0_0/.2)] hover:ring-input"
      >
        <span className="flex items-center gap-2">
          {agent ? (
            <ActorMark
              kind="agent"
              name={agent.name}
              className="size-5 text-[10px]"
            />
          ) : (
            <HarnessMark harness={session.harness} className="size-5" />
          )}
          <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">
            {session.title || sessionName(session, actors)}
          </span>
          <Working className="group-hover/tile:invisible" />
        </span>
        <span className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden [mask-image:linear-gradient(transparent,#000_45%)]">
          <span
            className={
              printed
                ? "font-mono text-[11.5px] leading-4.5 whitespace-pre-wrap text-muted-foreground"
                : "text-[13px] leading-5 text-muted-foreground"
            }
          >
            {words ? words.slice(-420) : (step ?? "Thinking")}
          </span>
        </span>
        <span className="flex items-center gap-2 text-[11.5px] text-faint">
          <span className="min-w-0 flex-1 truncate font-mono">
            {words && step ? step : ""}
          </span>
          {began && (
            <span className="shrink-0 tabular-nums">
              {spanLabel(Date.now() - Date.parse(began))}
            </span>
          )}
        </span>
      </Link>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Interrupt"
        title="Interrupt"
        onClick={() =>
          void perform(async () => void (await chat.interrupt(session.id)))
        }
        className="absolute top-2.5 right-2.5 opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100"
      >
        <SquareIcon />
      </Button>
    </div>
  );
}
