import { harnessLabels } from "./client";
import type { Actor, Harness } from "./client";
import type { Chat } from "./useChat";
import {
  chatPreview,
  folderName,
  listChats,
  sessionName,
  unreadIn,
} from "./chat";
import type {
  Approval,
  ChatSession,
  Conversation,
  DiscoveredSession,
} from "./chat";
import { consoleRows, dayGroup, foldStarted, rowLine } from "./console-rows";
import type { RowState } from "./console-rows";
import { liveMeeting } from "./meetings";
import type { Meeting } from "./meetings";
import { failureOf } from "./presence";
import { requestLine, requestsFor } from "./requests";
import { plainLine } from "./tool-view";

/** What the one list of conversations shows: everything one talks with, or one kind of it. */
export const listKinds = {
  all: "All",
  sessions: "Sessions",
  chats: "Chats",
} as const;
export type ListKind = keyof typeof listKinds;

const listGroups = {
  you: "For you",
  pinned: "Pinned",
  working: "Working",
  today: "Today",
  yesterday: "Yesterday",
  week: "Last 7 days",
  older: "Older",
} as const;
type ListGroup = keyof typeof listGroups;

/** Who a row is about, as its mark draws it. */
export type RowFace =
  | { kind: "actor"; actor: Actor }
  | { kind: "harness"; harness: Harness; outside?: boolean }
  | { kind: "group" | "meeting" };

/** A row of the list: a session with or without an agent, a person, a group or a meeting. */
export interface ListRow {
  key: string;
  group: ListGroup;
  at: number;
  /** Under the session that started it. */
  depth: number;
  face: RowFace;
  title: string;
  /** What it says now, or asks. */
  line: string;
  tone?: "asks" | "failed";
  /** News to its person. */
  strong: boolean;
  /** How its session is, or `live` for a meeting, `idle` for a chat. */
  state: RowState | "live";
  unread: number;
  folder?: string;
  asks?: Approval;
  session?: ChatSession;
  native?: DiscoveredSession;
  conversation?: Conversation;
  meeting?: Meeting;
  /** The sessions it started, folded under it. */
  started?: { count: number; open: boolean; state: RowState };
}

const failedNow = (session: ChatSession, at: number) =>
  (session.seen_at ?? 0) < at;

const chatFace = (
  c: Conversation,
  actors: Actor[],
  me: string | undefined,
  live: boolean,
): RowFace => {
  if (live || c.kind === "meeting") return { kind: "meeting" };
  const other =
    c.kind === "dm"
      ? actors.find(
          (a) => a.id === c.members.find((m) => m.actor_id !== me)?.actor_id,
        )
      : undefined;
  return other ? { kind: "actor", actor: other } : { kind: "group" };
};
const sessionFace = (session: ChatSession, actors: Actor[]): RowFace => {
  const agent = actors.find((a) => a.id === session.actor_id);
  return agent
    ? { kind: "actor", actor: agent }
    : { kind: "harness", harness: session.harness };
};

/** Everything one talks with, a row each, before it is grouped. */
export function listRows({
  chat,
  actors,
  me,
  natives,
  meetings,
  kind,
  archived = false,
  opened,
  query = "",
}: {
  chat: Chat;
  actors: Actor[];
  me: string | undefined;
  natives: DiscoveredSession[];
  meetings: Meeting[];
  kind: ListKind;
  archived?: boolean;
  /** The sessions whose started ones show. */
  opened: string[];
  query?: string;
}): ListRow[] {
  const name = (id: string) =>
    actors.find((a) => a.id === id)?.name ?? "Former member";
  const typed = query.trim().toLowerCase();
  const sessions =
    kind === "chats"
      ? []
      : foldStarted(
          consoleRows({
            sessions: chat.sessions.filter((s) => !!s.archived_at === archived),
            approvals: chat.approvals,
            chat,
            natives: archived ? [] : natives,
            live: !archived,
          }),
          new Set(opened),
          !!typed,
        ).map((one): ListRow => {
          const started = one.started;
          if (one.kind === "native")
            return {
              key: one.key,
              group: dayGroup(one.at),
              at: one.at ?? 0,
              depth: 0,
              face: {
                kind: "harness",
                harness: one.native.harness,
                outside: true,
              },
              title: one.native.title || "Untitled session",
              line: "Open in your terminal",
              strong: false,
              state: "idle",
              unread: 0,
              folder: one.native.workspace,
              native: one.native,
              started,
            };
          const { session, state } = one;
          const asks = chat.approvals.find(
            (a) => a.session_id === session.id && a.status === "pending",
          );
          const news =
            state === "asks" ||
            state === "unseen" ||
            (state === "failed" && failedNow(session, one.at));
          return {
            key: one.key,
            group: news
              ? "you"
              : session.pinned_at
                ? "pinned"
                : state === "running"
                  ? "working"
                  : dayGroup(one.at),
            at: asks?.created_at ?? one.at,
            depth: one.depth,
            face: sessionFace(session, actors),
            title: session.title || sessionName(session, actors),
            line:
              session.last_error === "signed_out"
                ? `${harnessLabels[session.harness]} is signed out on this computer`
                : rowLine(session, state, asks),
            tone:
              state === "asks"
                ? "asks"
                : state === "failed"
                  ? "failed"
                  : undefined,
            strong: news,
            state,
            unread: 0,
            folder: session.workspace,
            asks,
            session,
            started,
          };
        });
  const chats =
    kind === "sessions" || archived
      ? []
      : chat.conversations
          .filter(
            (c) =>
              c.kind !== "thread" &&
              (c.kind !== "meeting" ||
                meetings.some((m) => m.chat_id === c.id)),
          )
          .map((c): ListRow => {
            const meeting = liveMeeting(meetings, c.id);
            const unread = unreadIn(c);
            const at = c.last_message?.created_at ?? 0;
            return {
              key: `chat:${c.id}`,
              group: meeting || unread ? "you" : dayGroup(at || undefined),
              at: meeting ? Math.max(at, meeting.started_at) : at,
              depth: 0,
              face: chatFace(c, actors, me, !!meeting),
              title: c.title,
              line: meeting
                ? `${meeting.participants.map(name).join(", ")} in the room`
                : chatPreview(c, chat.conversations, chat.sessions, name, me)
                    .text,
              strong: unread > 0 || !!meeting,
              state: meeting ? "live" : "idle",
              unread,
              conversation: c,
              meeting,
            };
          });
  const rows = [...sessions, ...chats];
  return typed
    ? rows
        .filter((row) =>
          `${row.title} ${row.line} ${row.folder ?? ""} ${row.face.kind === "actor" ? row.face.actor.name : ""}`
            .toLowerCase()
            .includes(typed),
        )
        .map((row) => ({ ...row, depth: 0, started: undefined }))
    : rows;
}

/** The chats of the meetings that ended, which the list leaves out: the latest first. */
export const endedMeetingChats = (
  conversations: Conversation[],
  meetings: Meeting[],
) =>
  listChats(conversations, "groups").filter(
    (c) => c.kind === "meeting" && !liveMeeting(meetings, c.id),
  );

export interface ListSection {
  key: string;
  title: string;
  /** The folder it is, when the list is by folder. */
  folder?: string;
  rows: ListRow[];
}

/** The rows in their sections: what waits, what is pinned, what works, then by day; or by folder. */
export function listSections(rows: ListRow[], byFolder = false): ListSection[] {
  // Keep each session and its expanded descendants together through the sort.
  type Block = [ListRow, ...ListRow[]];
  const groups = new Map<string, Block[]>();
  let block: Block | undefined;
  for (const row of rows) {
    if (row.depth) {
      block?.push(row);
      continue;
    }
    block = [row];
    const key = byFolder ? row.folder : row.group;
    if (key === undefined) continue;
    const group = groups.get(key) ?? [];
    group.push(block);
    groups.set(key, group);
  }
  const urgent = (row: ListRow) => (row.tone === "asks" ? 0 : row.tone ? 1 : 2);
  const grouped = byFolder
    ? [...groups].map(([folder, rows]) => ({
        key: folder,
        title: folderName(folder),
        folder,
        rows,
      }))
    : (Object.keys(listGroups) as ListGroup[]).map((group) => ({
        key: group as string,
        title: listGroups[group] as string,
        rows: (groups.get(group) ?? []).sort(([a], [b]) =>
          group === "you" ? urgent(a) - urgent(b) || b.at - a.at : b.at - a.at,
        ),
      }));
  return grouped
    .filter((section) => section.rows.length)
    .map((section) => ({
      ...section,
      rows: section.rows.flat(),
    }));
}

/** Everything that waits for its person, the most pressing first: rooms, requests, failures, answers, chats. */
export function waitingRows(
  chat: Chat,
  actors: Actor[],
  me: string,
  meetings: Meeting[],
): ListRow[] {
  const asked = new Set(requestsFor(chat, me).map((a) => a.session_id));
  return listRows({
    chat,
    actors,
    me,
    natives: [],
    meetings,
    kind: "all",
    opened: chat.sessions.map((s) => s.id),
  })
    .filter(
      (row) =>
        row.group === "you" &&
        (!row.session ||
          (row.session.owner_id === me &&
            (!row.asks || asked.has(row.session.id)))),
    )
    .map((row) => ({
      ...row,
      depth: 0,
      line: row.asks
        ? requestLine(row.asks)
        : row.tone === "failed" && row.session
          ? (failureOf(row.session) ?? "It stopped on an error")
          : plainLine(row.line),
    }))
    .sort(
      (a, b) =>
        Number(!!b.asks) - Number(!!a.asks) ||
        Number(!!b.meeting) - Number(!!a.meeting) ||
        Number(b.tone === "failed") - Number(a.tone === "failed") ||
        Number(!!b.session) - Number(!!a.session) ||
        b.at - a.at,
    );
}
