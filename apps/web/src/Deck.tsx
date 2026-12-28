import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  consoleRows,
  draftOf,
  failureOf,
  folderName,
  requestsFor,
  saveDraft,
  sessionName,
  unreadIn,
} from "@zerolux/chat";
import type { Chat, ChatSession, Conversation, Perform } from "@zerolux/chat";
import type { Actor } from "./api";
import { ApprovalCard } from "./Approvals";
import { sendsOnEnter } from "./ChatView";
import { ChatFace } from "./List";
import { MessageText } from "@/components/message-text";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";

/** What waits for the person: a request, how a session ended, or words not read yet. */
export type Waiting =
  | {
      kind: "request";
      key: string;
      to: string;
      session: ChatSession;
      approval: Chat["approvals"][number];
    }
  | {
      kind: "ended";
      key: string;
      to: string;
      session: ChatSession;
      failed: boolean;
    }
  | { kind: "chat"; key: string; to: string; conversation: Conversation };

/** Everything that waits, the most pressing first: requests, failures, answers, then chats. */
export function waitingFor(chat: Chat, me: string): Waiting[] {
  const mine = chat.sessions.filter((s) => !s.archived_at && s.owner_id === me);
  const requests = requestsFor(chat, me).flatMap((approval): Waiting[] => {
    const session = mine.find((s) => s.id === approval.session_id);
    return session
      ? [
          {
            kind: "request",
            key: approval.id,
            to: `/console/${session.id}`,
            session,
            approval,
          },
        ]
      : [];
  });
  const ended = consoleRows({
    sessions: mine,
    approvals: chat.approvals,
    chat,
  }).flatMap((row): Waiting[] =>
    row.session &&
    (row.state === "unseen" ||
      (row.state === "failed" && (row.session.seen_at ?? 0) < (row.at ?? 0)))
      ? [
          {
            kind: "ended",
            key: row.session.id,
            to: `/console/${row.session.id}`,
            session: row.session,
            failed: row.state === "failed",
          },
        ]
      : [],
  );
  return [
    ...requests,
    ...ended.filter((one) => one.kind === "ended" && one.failed),
    ...ended.filter((one) => one.kind === "ended" && !one.failed),
    ...chat.conversations
      .filter((c) => c.kind !== "thread" && unreadIn(c) > 0)
      .map((conversation): Waiting => ({
        kind: "chat",
        key: conversation.id,
        to: `/chats/${conversation.id}`,
        conversation,
      })),
  ];
}

/** One line to answer with, kept as it is written; sending it is also having seen it. */
export function Reply({
  to,
  box,
  send,
  focus,
}: {
  focus?: boolean;
  to: string;
  box: string;
  send: (text: string) => void;
}) {
  const [text, setText] = useState(() => draftOf(box));
  const write = (next: string) => {
    setText(next);
    saveDraft(box, next);
  };
  const go = () => {
    if (!text.trim()) return;
    send(text.trim());
    write("");
  };
  return (
    <div className="flex min-w-0 flex-1 items-center rounded-lg bg-accent pr-1 pl-3 focus-within:bg-accent/70">
      <input
        autoFocus={focus}
        aria-label={`Reply to ${to}`}
        placeholder={`Reply to ${to}`}
        value={text}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (sendsOnEnter(e.nativeEvent)) go();
        }}
        className="h-9 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint"
      />
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Send"
        disabled={!text.trim()}
        onClick={go}
        className="size-7 rounded-md bg-foreground text-background hover:bg-foreground/85 hover:text-background disabled:bg-transparent disabled:text-faint"
      >
        <ArrowUpIcon />
      </Button>
    </div>
  );
}

/** What came, cut where the card ends: all of it is a click away. */
function Words({ children, to }: { children: ReactNode; to: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => setCut(el.scrollHeight > el.clientHeight + 4);
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, [children]);
  return (
    <div className="relative">
      <div
        ref={box}
        className={cn(
          "max-h-56 overflow-hidden [--reading:15px]",
          cut && "[mask-image:linear-gradient(#000_70%,transparent)]",
        )}
      >
        {children}
      </div>
      {cut && (
        <Link
          to={to}
          className="mt-1 inline-block text-[13px] text-muted-foreground hover:text-foreground"
        >
          Read it all
        </Link>
      )}
    </div>
  );
}

/**
 * What waits for the person, one thing at a time: answered here, without opening anything, and
 * the next one is there. Later leaves one for the end.
 */
export function Deck({
  chat,
  actors,
  me,
  busy,
  perform,
}: {
  chat: Chat;
  actors: Actor[];
  me: string;
  busy: boolean;
  perform: Perform;
}) {
  const found = waitingFor(chat, me);
  // The order one goes through them holds while others come; those put off are last.
  const order = useRef<string[]>([]);
  const keys = found.map((one) => one.key);
  // Until one is passed over, the most pressing is always the first.
  const moved = useRef(false);
  if (!moved.current) order.current = keys;
  order.current = [
    ...order.current.filter((key) => keys.includes(key)),
    ...keys.filter((key) => !order.current.includes(key)),
  ];
  const all = order.current.map((key) => found.find((one) => one.key === key)!);
  const [at, setPlace] = useState(0);
  const setAt = (next: number | ((i: number) => number)) => {
    moved.current = true;
    setPlace(next);
  };
  const index = Math.min(at, Math.max(0, all.length - 1));
  const one = all[index];
  const card = useRef<HTMLDivElement>(null);
  const last = useRef({ key: one?.key, index });
  // The next one comes from where it waited; going back, from the other side.
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { key: one?.key, index };
    if (!one || was.key === one.key || was.key === undefined) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const back = index < was.index;
    card.current?.animate?.(
      [
        {
          opacity: 0,
          transform: back ? "translateX(-28px)" : "translateY(14px) scale(.97)",
        },
        { opacity: 1, transform: "none" },
      ],
      { duration: 260, easing: "cubic-bezier(.2,.9,.25,1)" },
    );
  }, [one, index]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (
        el.closest("input,textarea,[contenteditable],[role=menu],[role=dialog]")
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight")
        setAt((i) => Math.min(i + 1, order.current.length - 1));
      else if (e.key === "ArrowLeft") setAt((i) => Math.max(i - 1, 0));
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  if (!one) return null;
  const name = (id: string) =>
    actors.find((a) => a.id === id)?.name ?? "Former member";
  const later = () => {
    moved.current = true;
    order.current = [
      ...order.current.filter((key) => key !== one.key),
      one.key,
    ];
    setAt(index >= all.length - 1 ? 0 : index);
    last.current.key = one.key;
  };
  let body: ReactNode;
  if (one.kind === "request")
    body = (
      <ApprovalCard
        bare
        approval={one.approval}
        chat={chat}
        actors={actors}
        busy={busy}
        perform={perform}
        show={() => {}}
      />
    );
  else {
    const session = one.kind === "ended" ? one.session : undefined;
    const conversation = one.kind === "chat" ? one.conversation : undefined;
    const agent = session && actors.find((a) => a.id === session.actor_id);
    const title = session
      ? session.title || sessionName(session, actors)
      : conversation!.title;
    const done = () =>
      session
        ? chat.markSeen(session.id, session.output_at ?? Date.now())
        : chat.markRead(conversation!.id, conversation!.last_seq);
    const other =
      conversation?.kind === "dm"
        ? actors.find(
            (a) =>
              a.id !== me &&
              conversation.members.some((m) => m.actor_id === a.id),
          )
        : undefined;
    body = (
      <article className="flex flex-col gap-3">
        <div className="flex items-center gap-2.5">
          {session ? (
            agent ? (
              <ActorMark
                kind="agent"
                name={agent.name}
                className="size-6 text-[11px]"
              />
            ) : (
              <HarnessMark harness={session.harness} className="size-6" />
            )
          ) : (
            <ChatFace
              conversation={conversation!}
              other={other}
              className="size-6"
            />
          )}
          <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold">
            {title}
          </h3>
          <span className="shrink-0 text-[12.5px] text-faint">
            {session
              ? [agent?.name, folderName(session.workspace)]
                  .filter(Boolean)
                  .join(", ")
              : `${unreadIn(conversation!)} new`}
          </span>
        </div>
        {one.kind === "ended" && one.failed ? (
          <p className="text-[15px] leading-relaxed text-destructive">
            {failureOf(one.session) ?? "It stopped on an error."}
          </p>
        ) : (
          <Words to={one.to}>
            {session ? (
              <MessageText text={session.summary ?? ""} />
            ) : (
              <>
                {conversation!.kind !== "dm" && (
                  <span className="text-[13px] font-medium">
                    {name(conversation!.last_message!.author_id)}
                  </span>
                )}
                <MessageText text={conversation!.last_message?.text ?? ""} />
              </>
            )}
          </Words>
        )}
        <div className="flex items-center gap-2">
          <Reply
            key={one.key}
            to={agent?.name ?? title}
            box={session ? session.id : conversation!.id}
            send={(text) => {
              if (session) void chat.input(session.id, text).catch(() => {});
              else
                void chat.send(conversation!, {
                  id: crypto.randomUUID(),
                  text,
                });
              done();
            }}
          />
          <Button variant="outline" onClick={done} className="h-9">
            <CheckIcon />
            Done
          </Button>
        </div>
      </article>
    );
  }
  const left = all.length - 1;
  return (
    <section aria-label="Waiting for you" className="flex flex-col gap-2">
      <header className="flex h-7 items-center gap-1 px-1 text-[13px] text-muted-foreground">
        <span>
          {all.length === 1
            ? "One thing waits for you"
            : `${all.length} things wait for you`}
        </span>
        {left > 0 && (
          <span className="ml-auto flex items-center">
            <button
              type="button"
              onClick={later}
              className="mr-1 h-7 rounded-md px-2 transition-colors hover:bg-accent hover:text-foreground"
            >
              Later
            </button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Previous"
              disabled={index === 0}
              onClick={() => setAt(index - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="min-w-9 text-center tabular-nums">
              {index + 1} / {all.length}
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Next"
              disabled={index === all.length - 1}
              onClick={() => setAt(index + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </span>
        )}
      </header>
      <div className="relative">
        {/* The ones behind it, seen by their edge. */}
        {left > 1 && (
          <span
            aria-hidden
            className="absolute inset-x-6 -bottom-3 h-10 rounded-2xl bg-card/60 shadow-xs ring-1 ring-border/60"
          />
        )}
        {left > 0 && (
          <span
            aria-hidden
            className="absolute inset-x-3 -bottom-1.5 h-10 rounded-2xl bg-card/80 shadow-xs ring-1 ring-border/70"
          />
        )}
        <div
          ref={card}
          className="relative rounded-2xl bg-card p-4 shadow-[0_1px_2px_rgb(0_0_0/.04),0_8px_24px_-12px_rgb(0_0_0/.14)] ring-1 ring-border"
        >
          {body}
        </div>
      </div>
    </section>
  );
}
