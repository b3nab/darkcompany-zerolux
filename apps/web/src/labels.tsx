import type { ReactNode } from "react";
import { TalkMark } from "./talk";
import {
  BlocksIcon,
  BotIcon,
  ChartNoAxesColumnIcon,
  FileQuestionMarkIcon,
  HandIcon,
  HouseIcon,
  MessageSquarePlusIcon,
  PhoneIcon,
  SettingsIcon,
  SquarePenIcon,
  UsersIcon,
} from "lucide-react";
import {
  activityAt,
  folderName,
  harnessLabels,
  rowState,
  sessionAttention,
  sessionName,
  unreadIn,
} from "@zerolux/chat";
import type { Chat, DiscoveredSession, Meeting, Perform } from "@zerolux/chat";
import type { Actor } from "./api";
import { keyOf } from "./browse";
import { ChatFace, Mark, Peek } from "./List";
import type { PlaceAt } from "./Side";
import type { TabLabel } from "./strip";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { Working } from "@/components/working";

/** How each page is named in its tab: what it is, whose, and what it is up to now. */
export function tabLabels({
  chat,
  actors,
  me,
  natives,
  places,
  meetings,
  talking,
  perform,
}: {
  chat: Chat;
  actors: Actor[];
  me?: string;
  natives: DiscoveredSession[];
  places: PlaceAt[];
  meetings: Meeting[];
  /** The session one talks with. */
  talking?: string;
  perform: Perform;
}): (path: string) => TabLabel {
  const actor = (id?: string | null) => actors.find((a) => a.id === id);
  const mark = (a: Actor) => (
    <ActorMark kind={a.kind} name={a.name} className="size-4.5 text-[9.5px]" />
  );
  const plain = (icon: ReactNode, title: string): TabLabel => ({
    title,
    mark: icon,
  });
  return (path) => {
    const [page, room] = keyOf(path).split("#");
    const [, first, second, third] = page!.split("/");
    if (first === "console" && second === "native") {
      const native = natives.find((n) => n.id === decodeURIComponent(third!));
      return {
        title: native?.title || "Session",
        mark: (
          <HarnessMark
            harness={native?.harness ?? "claude-code"}
            className="size-4.5 opacity-60"
          />
        ),
      };
    }
    const session =
      first === "console"
        ? chat.sessions.find((s) => s.id === second)
        : undefined;
    if (session) {
      const agent = actor(session.actor_id);
      const state = rowState(sessionAttention(session, chat.approvals));
      const asks = chat.approvals.find(
        (a) => a.session_id === session.id && a.status === "pending",
      );
      const own = agent ? (
        mark(agent)
      ) : (
        <HarnessMark harness={session.harness} className="size-4.5" />
      );
      const title = session.title || sessionName(session, actors);
      return {
        title,
        mark: own,
        // One light at a time: a tab has room for one.
        state:
          talking === session.id ? (
            <TalkMark session={session.id} />
          ) : (
            state !== "idle" && <Mark state={state} />
          ),
        peek: (
          <Peek
            chat={chat}
            perform={perform}
            row={{
              mark: own,
              title,
              about: [
                agent?.name,
                harnessLabels[session.harness],
                folderName(session.workspace),
              ]
                .filter(Boolean)
                .join(", "),
              at: activityAt(session, chat),
              session,
              state,
              asks,
            }}
          />
        ),
      };
    }
    if (first === "chats" && second === "new")
      return plain(<MessageSquarePlusIcon />, "New chat");
    const talk =
      first === "chats"
        ? chat.conversations.find((c) => c.id === second)
        : undefined;
    if (talk) {
      const other =
        talk.kind === "dm"
          ? actor(talk.members.find((m) => m.actor_id !== me)?.actor_id)
          : undefined;
      const unread = unreadIn(talk);
      return {
        title: talk.title,
        mark: (
          <ChatFace
            conversation={talk}
            other={other}
            className="size-4.5 text-[9.5px] [&>svg]:size-3!"
          />
        ),
        state: unread > 0 && (
          <span
            role="img"
            aria-label={`${unread} new`}
            className="text-[12px] font-semibold text-attention tabular-nums"
          >
            {unread}
          </span>
        ),
      };
    }
    if (first === "meetings") {
      const meeting = meetings.find((m) => m.id === room);
      return {
        title: meeting?.title ?? "Meetings",
        mark: <PhoneIcon className={meeting && "text-agent"} />,
        state: meeting && <Working label="Live" className="w-4" />,
      };
    }
    if (first === "agents") {
      const agent = actor(second);
      if (agent) return { title: agent.name, mark: mark(agent) };
    }
    if (first === "org" && second === "hire")
      return plain(<BotIcon />, "New agent");
    if (first === "org") return plain(<UsersIcon />, "People");
    if (first === "settings") return plain(<SettingsIcon />, "Settings");
    if (first === "usage")
      return plain(<ChartNoAxesColumnIcon />, "Plans and usage");
    if (first === "extensions") return plain(<BlocksIcon />, "Extensions");
    if (page === "/") return plain(<HouseIcon />, "Home");
    if (first === "new") return plain(<SquarePenIcon />, "New session");
    if (first === "approvals") return plain(<HandIcon />, "For you");
    const place = places.find(({ to }) => to === page);
    if (place) {
      const Icon = place.icon;
      return plain(<Icon />, place.label);
    }
    // Not read yet is not missing.
    if (!chat.known && (first === "console" || first === "chats"))
      return plain(null, first === "chats" ? "Chat" : "Session");
    return plain(<FileQuestionMarkIcon />, "Not found");
  };
}
