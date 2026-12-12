import { useEffect } from "react";
import { folderName, messageTime } from "./chat";
import type { ChatSession } from "./chat";
import { kernelUrl, request } from "./client";
import type { Actor, Harness } from "./client";
import { rereadShown, sharedRead, useSharedRead } from "./shared-read";

/** One of an agent's sessions, as a chapter of its thread. */
export interface Chapter {
  session_id: string;
  /** The folder it worked in. */
  folder: string;
  harness: Harness;
  status: ChatSession["status"];
  stopped: boolean;
  started_at: number;
  /** When it last did something; null before its first step. */
  last_at: number | null;
  title: string;
}

/**
 * An agent's work as one thread: its sessions one after the other, the oldest first. Each
 * chapter's events are its session's own.
 */
export interface AgentThread {
  chapters: Chapter[];
  /** The session words written to the agent now would reach; null when they would start one. */
  current: string | null;
}

const path = (actorId: string, rest: string) =>
  `/actors/${encodeURIComponent(actorId)}/${rest}`;

/**
 * Where a session's box keeps unsent words. One's own agent's sessions are chapters of its
 * thread, with one box, the agent's; any other session has its own.
 */
export function sessionBox(
  session: Pick<ChatSession, "id" | "actor_id">,
  actors: readonly (Pick<Actor, "id"> &
    Partial<Pick<Actor, "kind" | "owner_id">>)[],
  me?: string,
) {
  const actor = actors.find((a) => a.id === session.actor_id);
  return actor?.kind === "agent" && !!me && actor.owner_id === me
    ? `agent:${actor.id}`
    : session.id;
}

// One reader for each kernel, for its whole life: shared reads go by the reader.
const readers = new Map<string, (actorId: string) => Promise<AgentThread>>();
function readerOf(kernel: string) {
  let read = readers.get(kernel);
  if (!read) {
    read = (actorId) => request<AgentThread>(kernel, path(actorId, "thread"));
    readers.set(kernel, read);
  }
  return read;
}

/** An agent's thread, read again whenever the sessions change. Nothing for no agent. */
export function useAgentThread(
  actorId: string | undefined,
  kernel = kernelUrl(),
) {
  const read = readerOf(kernel);
  const { read: thread } = useSharedRead(read, actorId ?? "", !!actorId);
  useEffect(() => {
    if (actorId) void sharedRead(read, actorId, true);
  }, [read, actorId]);
  return { thread: thread?.items, error: thread?.error ?? "" };
}

/** The sessions changed, or notices may have been missed: every thread shown is read again. */
export const threadsNotice = (kernel: string) => rereadShown(readerOf(kernel));

/** Reads an agent's thread again, as it is now. */
export const readThread = (kernel: string, actorId: string) =>
  sharedRead(readerOf(kernel), actorId);

/**
 * Gives an agent its folder, where the words written to it go to work: one that exists on the
 * kernel's computer, answered as the kernel keeps it.
 */
export const setAgentFolder = (
  actorId: string,
  folder: string,
  kernel = kernelUrl(),
) =>
  request<{ actor: Actor }>(
    kernel,
    path(actorId, "folder"),
    { folder },
    undefined,
    "PUT",
  ).then((answer) => answer.actor);

/** The chapter words written to the agent now would go on in, if there is one. */
export const currentChapter = (thread: AgentThread | undefined) =>
  thread?.chapters.find((chapter) => chapter.session_id === thread.current);

/** The session an agent's thread opens at: the one its words would go on in, else its last. */
export const openingChapter = (thread: AgentThread | undefined) =>
  thread?.current ?? thread?.chapters.at(-1)?.session_id;

/**
 * Where words written to an agent go to work now: its folder, or before it has one, the
 * folder its thread goes on in. Unknown when the kernel has none to give: one is to be chosen.
 */
export const agentFolder = (
  actor: Pick<Actor, "folder">,
  thread: AgentThread | undefined,
) => actor.folder ?? currentChapter(thread)?.folder;

/**
 * A chapter in one line: when it last worked, to the minute, so two of one day read apart; in
 * which folder; on what.
 */
export const chapterLabel = (chapter: Chapter, now = Date.now()) =>
  [
    messageTime(chapter.last_at ?? chapter.started_at, now),
    folderName(chapter.folder),
    chapter.title,
  ]
    .filter(Boolean)
    .join(" · ");
