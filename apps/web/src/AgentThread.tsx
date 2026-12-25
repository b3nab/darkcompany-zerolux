import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  agentBox,
  agentFolder,
  agentPresence,
  draftOf,
  harnessLabels,
  saveDraft,
  useAgentThread,
  useFollowedDraft,
  useVoice,
} from "@zerolux/chat";
import type { AgentThread as Thread, Chat, Host, Perform } from "@zerolux/chat";
import type { Actor } from "./api";
import { AgentFolder, SentInputBubble, SessionView } from "./Console";
import type { ThreadShown } from "./Console";
import { heldRecordings } from "./draft-files";
import { Composer } from "@/components/composer";
import { ActorMark } from "@/components/presence";

/**
 * The chapter of an agent's thread that shows: the one asked for, else the one its words
 * would go on in, else its last.
 */
export const chapterShown = (thread: Thread | undefined, asked?: string) =>
  asked ?? thread?.current ?? thread?.chapters.at(-1)?.session_id;

/**
 * An agent's work as one thread: its sessions one after the other, as chapters. The one its
 * words would go on in is shown, or the one asked for; the others are lines around it. The box
 * writes to the agent, or to the chapter asked for.
 */
export function AgentThread({
  agent,
  session: own,
  chat,
  actors,
  hosts,
  busy,
  perform,
}: {
  agent: Actor;
  /** The chapter the page is of: a session's own page shows its agent's thread there. */
  session?: string;
  chat: Chat;
  actors: Actor[];
  hosts?: Host[];
  busy: boolean;
  perform: Perform;
}) {
  const { thread, error } = useAgentThread(agent.id);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // A file of another chapter, opened once that chapter shows.
  const [opens, setOpens] = useState<{ session: string; path: string }>();
  const asked = own ?? params.get("session") ?? undefined;
  const shown = chapterShown(thread, asked);
  const around: ThreadShown = {
    actor: agent,
    chapters: thread?.chapters ?? [],
    folder: agentFolder(agent, thread),
    asked: !!asked,
    box: own ?? agentBox(agent.id),
    show: (id, file) => {
      setOpens(id && file ? { session: id, path: file } : undefined);
      // A session's page goes to the other session's; the agent's stays, on that chapter.
      if (own) void navigate(id ? `/console/${id}` : `/agents/${agent.id}`);
      else setParams(id ? { session: id } : {}, { replace: true });
    },
  };
  const session = chat.sessions.find((one) => one.id === shown);
  if (session)
    return (
      <SessionView
        key={session.id}
        session={session}
        chat={chat}
        actors={actors}
        hosts={hosts}
        busy={busy}
        perform={perform}
        thread={around}
        opens={opens?.session === session.id ? opens.path : undefined}
      />
    );
  return (
    <FirstWords
      thread={around}
      chat={chat}
      // Before its thread is read, or its new session is listed, only its name.
      note={shown || (!thread && !error) ? "" : error || "No sessions yet."}
    />
  );
}

/** An agent before its first session: its name, and the box for the words that start one. */
function FirstWords({
  thread,
  chat,
  note,
}: {
  thread: ThreadShown;
  chat: Chat;
  note: string;
}) {
  const { actor } = thread;
  const voice = useVoice();
  // Unsent words stay with the agent, as its page's box keeps them.
  const drafts = agentBox(actor.id);
  const [text, setText] = useState(() => draftOf(drafts));
  useFollowedDraft(drafts, setText);
  const write = (next: string) => {
    setText(next);
    saveDraft(drafts, next);
  };
  const [sending, setSending] = useState(false);
  // The box empties as they go: words that did not show below, to send again or let go.
  const send = (words: string) => {
    if (!words.trim()) return Promise.resolve();
    if (words === text) write("");
    setSending(true);
    return chat
      .inputAgent(actor.id, words.trim())
      .then(
        (taken) => thread.show(taken.session.id),
        () => undefined,
      )
      .finally(() => setSending(false));
  };
  const waiting = chat
    .sentInputs("", [], [])
    .filter((input) => input.agent?.id === actor.id);
  return (
    <section
      aria-label={`${actor.name}'s thread`}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex min-h-14 shrink-0 items-center gap-3 border-b px-3 py-2 md:px-5">
        <ActorMark
          kind="agent"
          name={actor.name}
          id={actor.id}
          className="size-8"
        />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-mono text-[15px] font-medium text-agent-foreground">
            {actor.name}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {[
              agentPresence(actor.id, chat).label,
              actor.harness && harnessLabels[actor.harness],
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 md:px-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-3">
          <p className="text-sm text-faint">{note}</p>
          {waiting.map((input) => (
            <SentInputBubble
              key={input.id}
              input={input}
              retry={() => void chat.retryInput(input.id).catch(() => {})}
              drop={() => chat.dropInput(input.id)}
            />
          ))}
        </div>
      </div>
      <Composer
        label={`Write to ${actor.name}`}
        placeholder={`Write to ${actor.name}`}
        text={text}
        setText={write}
        open
        busy={sending}
        send={() => void send(text)}
        settings={<AgentFolder thread={thread} />}
        voice={{
          transcription: voice.available,
          hold: heldRecordings(drafts),
        }}
      />
    </section>
  );
}
