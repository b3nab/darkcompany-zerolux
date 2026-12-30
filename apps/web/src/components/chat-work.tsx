import { useMemo } from "react";
import { ChevronRightIcon } from "lucide-react";
import { currentStep, sessionBlocks, turnLine } from "@zerolux/chat";
import type { ChatTurn, RecordOf } from "@zerolux/chat";
import { SessionBlocks } from "@/components/session-blocks";
import { Working } from "@/components/working";
import type { ChatTitle } from "@/components/tool-call";

/** A turn's blocks as a chat shows them: its end is already in the line above. */
const workBlocks = (turn: ChatTurn | undefined) =>
  sessionBlocks(turn?.events ?? []).filter((b) => b.kind !== "turn");

/** What the agent did, under the message that asked: one line, open for the whole turn. */
export function WorkLine({
  name,
  turn,
  record,
  open,
  toggle,
  chatTitle,
}: {
  name: string;
  turn: ChatTurn;
  /** The session it is read from. */
  record?: RecordOf;
  open: boolean;
  toggle: () => void;
  chatTitle?: ChatTitle;
}) {
  const all = useMemo(() => sessionBlocks(turn.events), [turn]);
  const blocks = all.filter((b) => b.kind !== "turn");
  return (
    <li className="mt-1 ml-11 flex min-w-0 flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="group -mx-1.5 flex w-fit max-w-full items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-left text-[12.5px] text-faint transition-colors hover:bg-accent hover:text-muted-foreground"
      >
        <ChevronRightIcon
          aria-hidden
          className="size-3 shrink-0 transition-transform group-aria-expanded:rotate-90 motion-reduce:transition-none"
        />
        <span className="truncate">
          <span className="font-medium text-foreground">{name}</span>{" "}
          {turnLine(turn, all)}
        </span>
      </button>
      {open && (
        <WorkBlocks blocks={blocks} record={record} chatTitle={chatTitle} />
      )}
    </li>
  );
}

/** An agent at work on this chat: its step now, open for the turn so far. */
export function LiveWork({
  name,
  turn,
  record,
  open,
  toggle,
  busy,
  interrupt,
  chatTitle,
}: {
  name: string;
  /** Absent until its turn is read. */
  turn?: ChatTurn;
  /** The session it is read from. */
  record?: RecordOf;
  open: boolean;
  toggle: () => void;
  busy: boolean;
  /** The owner's alone: absent for anyone else. */
  interrupt?: () => void;
  chatTitle?: ChatTitle;
}) {
  const blocks = useMemo(() => workBlocks(turn), [turn]);
  const step = currentStep(blocks);
  return (
    <div className="flex min-w-0 flex-col">
      <div className="-ml-2 flex max-w-full items-center gap-1 self-start text-[13px] text-muted-foreground">
        <button
          type="button"
          aria-expanded={open}
          disabled={!turn}
          onClick={toggle}
          title={turn ? (open ? "Hide the work" : "Show the work") : undefined}
          className="group flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1 transition-colors enabled:hover:bg-accent"
        >
          <Working label={`${name} is working`} />
          <span className="truncate">
            {name}
            <span className="text-faint">
              {step ? ` · ${step}` : " is working"}
            </span>
          </span>
          {turn && (
            <ChevronRightIcon
              aria-hidden
              className="size-3 shrink-0 transition-transform group-aria-expanded:rotate-90 motion-reduce:transition-none"
            />
          )}
        </button>
        {interrupt && (
          <button
            type="button"
            disabled={busy}
            title={`Interrupt ${name}`}
            onClick={interrupt}
            className="shrink-0 rounded-md px-2 py-1 transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            Interrupt
          </button>
        )}
      </div>
      {open && blocks.length > 0 && (
        <WorkBlocks
          blocks={blocks}
          working
          record={record}
          chatTitle={chatTitle}
        />
      )}
    </div>
  );
}

function WorkBlocks({
  blocks,
  working,
  record,
  chatTitle,
}: {
  blocks: ReturnType<typeof workBlocks>;
  working?: boolean;
  record?: RecordOf;
  chatTitle?: ChatTitle;
}) {
  return (
    <div className="mt-2 mb-1 ml-1.5 flex flex-col gap-2 border-l pl-4">
      <SessionBlocks
        blocks={blocks}
        working={working}
        record={record}
        chatTitle={chatTitle}
      />
    </div>
  );
}
