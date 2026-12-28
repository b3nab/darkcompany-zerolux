import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { CheckIcon, CornerUpLeftIcon, SquareIcon } from "lucide-react";
import { cn } from "cn";
import {
  currentStep,
  folderName,
  permissionShown,
  plainLine,
  questionAnswer,
  questionsOf,
  rowTime,
  sessionBlocks,
  unreadIn,
  useSessionEvents,
  useSessionLive,
} from "@zerolux/chat";
import type {
  Approval,
  Chat,
  ChatSession,
  Conversation,
  Perform,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { ApprovalCard } from "./Approvals";
import { Reply } from "./Deck";
import { MessageText } from "@/components/message-text";
import { Button, buttonVariants } from "@/components/ui/button";

/** What a line of the board says at its end: where it is now, and what one can do about it. */
export interface Spoken {
  key: string;
  to: string;
  title: string;
  at: number;
  group: string;
  line?: string;
  tone?: "asks" | "failed";
  asks?: Approval;
  running?: boolean;
  session?: ChatSession;
  conversation?: Conversation;
  room?: string;
  about: string;
}

const act = "h-7 rounded-md px-2.5 text-[13px]";

/** A session at work: the words it says now, else its step. */
export function Going({ session, chat }: { session: ChatSession; chat: Chat }) {
  const { events } = useSessionEvents(
    session.id,
    chat.outputs[session.id]?.end,
  );
  const blocks = useMemo(() => sessionBlocks(events), [events]);
  const live = useSessionLive(session.id, chat.live, events).at(-1);
  const step = currentStep(blocks);
  const words = live?.text.trim();
  // The end of what it says is the news: it is what stays in sight.
  return live?.kind === "output" || !words ? (
    <span className="truncate font-mono text-[12.5px]">
      {step ?? words?.split("\n").at(-1) ?? "Thinking"}
    </span>
  ) : (
    <span className="truncate">{plainLine(words)}</span>
  );
}

/** What one can do about something that waits: allow, answer, join, sign in. */
export function Acts({
  one,
  chat,
  busy,
  perform,
  more,
}: {
  one: Spoken;
  chat: Chat;
  busy: boolean;
  perform: Perform;
  /** Shows the rest of it, where a press is not enough to answer. */
  more: () => void;
}) {
  const navigate = useNavigate();
  const { asks, session } = one;
  if (asks?.kind === "permission")
    return (
      <>
        <Button
          data-do
          className={act}
          disabled={busy}
          onClick={() =>
            void perform(() => chat.decide(asks.id, "allow", { scope: "once" }))
          }
        >
          Allow once
        </Button>
        <Button
          data-do
          variant="ghost"
          className={act}
          disabled={busy}
          onClick={() => void perform(() => chat.decide(asks.id, "deny", {}))}
        >
          Deny
        </Button>
      </>
    );
  if (asks) {
    const questions = asks.kind === "question" ? questionsOf(asks) : [];
    const [only] = questions;
    const quick =
      only &&
      questions.length === 1 &&
      !only.multiple &&
      only.options.length > 0 &&
      only.options.length <= 3 &&
      only.options.every((o) => o.label.length < 24);
    return quick ? (
      only.options.map((option) => (
        <Button
          key={option.label}
          data-do
          variant="outline"
          title={option.description ?? undefined}
          className={act}
          disabled={busy}
          onClick={() => {
            const chosen = questionAnswer(
              questions,
              { [only.id]: [option.label] },
              {},
            );
            if (typeof chosen !== "string")
              void perform(() => chat.answer(asks.id, chosen));
          }}
        >
          {option.label}
        </Button>
      ))
    ) : (
      <Button data-do className={act} onClick={more}>
        Answer
      </Button>
    );
  }
  if (one.room || session?.last_error === "signed_out")
    return (
      <Button
        data-do
        variant="outline"
        className={act}
        onClick={() => navigate(one.to)}
      >
        {one.room ? "Join" : "Sign in"}
      </Button>
    );
  return null;
}

export function Say({
  one,
  chat,
  actors,
  busy,
  perform,
  open,
  setOpen,
}: {
  one: Spoken;
  chat: Chat;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const { asks, session, conversation } = one;
  const shown = asks?.kind === "permission" ? permissionShown(asks) : undefined;
  const questions = asks?.kind === "question" ? questionsOf(asks) : [];
  const quick =
    questions.length === 1 &&
    !questions[0]!.multiple &&
    questions[0]!.options.length > 0 &&
    questions[0]!.options.length <= 3 &&
    questions[0]!.options.every((o) => o.label.length < 24)
      ? questions[0]
      : undefined;
  const unread = conversation ? unreadIn(conversation) : 0;
  const news = one.group === "you" && !asks;
  const seen = () =>
    session
      ? chat.markSeen(session.id, session.output_at ?? Date.now())
      : chat.markRead(conversation!.id, conversation!.last_seq);
  let words: ReactNode = one.line;
  let acts: ReactNode;
  if (asks) {
    words = shown?.command ? (
      <code className="truncate font-mono text-[12.5px]">{shown.command}</code>
    ) : (
      (questions[0]?.question ?? one.line)
    );
    acts = shown ? (
      <>
        <Button
          data-do
          className={act}
          disabled={busy}
          onClick={() =>
            void perform(() => chat.decide(asks.id, "allow", { scope: "once" }))
          }
        >
          Allow once
        </Button>
        <Button
          data-do
          variant="ghost"
          className={act}
          disabled={busy}
          onClick={() => void perform(() => chat.decide(asks.id, "deny", {}))}
        >
          Deny
        </Button>
      </>
    ) : quick ? (
      quick.options.map((option) => (
        <Button
          key={option.label}
          data-do
          variant="outline"
          title={option.description ?? undefined}
          className={act}
          disabled={busy}
          onClick={() => {
            const chosen = questionAnswer(
              questions,
              { [quick.id]: [option.label] },
              {},
            );
            if (typeof chosen !== "string")
              void perform(() => chat.answer(asks.id, chosen));
          }}
        >
          {option.label}
        </Button>
      ))
    ) : (
      <Button data-do className={act} onClick={() => setOpen(!open)}>
        Answer
      </Button>
    );
  } else if (one.room)
    acts = (
      <Button
        data-do
        variant="outline"
        className={act}
        onClick={() => navigate(one.to)}
      >
        Join
      </Button>
    );
  else if (session?.last_error === "signed_out")
    acts = (
      <Button
        data-do
        variant="outline"
        className={act}
        onClick={() => navigate(one.to)}
      >
        Sign in
      </Button>
    );
  else if (one.running && session)
    words = <Going session={session} chat={chat} />;
  const later = !asks && !one.room && (
    <span className="hidden shrink-0 items-center group-focus-within/row:flex group-hover/row:flex">
      {one.running && session ? (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Interrupt"
          title="Interrupt"
          onClick={() =>
            void perform(async () => void (await chat.interrupt(session.id)))
          }
        >
          <SquareIcon />
        </Button>
      ) : news ? (
        <>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Reply"
            title="Reply"
            onClick={() => setOpen(true)}
          >
            <CornerUpLeftIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Done"
            title="Done"
            onClick={seen}
          >
            <CheckIcon />
          </Button>
        </>
      ) : null}
    </span>
  );
  return (
    <div className="flex h-full min-w-0 flex-1 items-center gap-3 pr-5 pl-7">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${one.title}: ${one.line ?? ""}`}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex h-full min-w-0 flex-1 items-center truncate text-left text-[13.5px] text-muted-foreground outline-none",
          (asks || news || one.room) && "text-foreground",
          one.tone === "failed" && one.group === "you" && "text-destructive",
        )}
      >
        <span className="flex min-w-0 truncate">
          <span className={cn("min-w-0 truncate", open && "text-faint")}>
            {open
              ? one.about
                  .split("\n")
                  .map((part) =>
                    part.startsWith("/") ? folderName(part) : part,
                  )
                  .join(", ")
              : words}
          </span>
        </span>
      </button>
      {acts && <span className="flex shrink-0 items-center gap-1">{acts}</span>}
      {later}
      <time className="w-15 shrink-0 text-right text-[12px] whitespace-nowrap text-faint tabular-nums">
        {unread > 1 ? `${unread} new` : one.at > 0 && rowTime(one.at)}
      </time>
    </div>
  );
}

/** The rest of it, under its line: read and answered where it is. */
export function Whole({
  one,
  chat,
  actors,
  busy,
  perform,
  close,
}: {
  one: Spoken;
  chat: Chat;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
  close: () => void;
}) {
  const { asks, session, conversation } = one;
  if (asks)
    return (
      <ApprovalCard
        bare
        approval={asks}
        chat={chat}
        actors={actors}
        busy={busy}
        perform={perform}
      />
    );
  const text = session?.summary ?? conversation?.last_message?.text;
  return (
    <div className="flex flex-col gap-3">
      {one.tone === "failed" && (
        <p className="text-[15px] leading-relaxed text-destructive">
          {one.line}
        </p>
      )}
      {text && one.tone !== "failed" && (
        <div className="max-h-[46vh] overflow-y-auto [--reading:15px]">
          <MessageText text={text} />
        </div>
      )}
      {(session || conversation) && (
        <div className="flex items-center gap-1.5">
          <Reply
            to={one.title}
            box={session ? session.id : conversation!.id}
            focus
            send={(words) => {
              if (session) {
                void chat.input(session.id, words).catch(() => {});
                chat.markSeen(session.id, session.output_at ?? Date.now());
              } else {
                void chat.send(conversation!, {
                  id: crypto.randomUUID(),
                  text: words,
                });
                chat.markRead(conversation!.id, conversation!.last_seq);
              }
              close();
            }}
          />
          <Link
            to={one.to}
            className={buttonVariants({ variant: "outline", className: "h-9" })}
          >
            Open
          </Link>
          {one.group === "you" && (
            <Button
              variant="outline"
              className="h-9"
              onClick={() => {
                if (session)
                  chat.markSeen(session.id, session.output_at ?? Date.now());
                else chat.markRead(conversation!.id, conversation!.last_seq);
                close();
              }}
            >
              <CheckIcon />
              Done
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
