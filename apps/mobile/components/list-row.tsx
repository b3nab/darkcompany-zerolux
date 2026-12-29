import { useRouter } from "expo-router";
import type { Href } from "expo-router";
import { ChevronRightIcon, PhoneIcon, UsersIcon } from "lucide-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  agentMembers,
  rowLine,
  rowTime,
  useSessionSummary,
} from "@zerolux/chat";
import type { ChatSession, DayLines, ListRow, RowFace } from "@zerolux/chat";
import type { MenuEntry, RowAction } from "@zerolux/ui";
import { MenuLink } from "@/components/action-menu";
import { DayTrack } from "@/components/day-track";
import { HarnessMark } from "@/components/harness-mark";
import { ActorMark } from "@/components/member";
import { useSessionMenu } from "@/components/session";
import { StateMark } from "@/components/state-mark";
import { SwipeRow } from "@/components/swipe-row";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { mirror } from "@/src/direction";
import { useSession } from "@/src/kernel";
import { myHome } from "@/src/home-items";

const boxes = { sm: "size-7 rounded-full", md: "size-9 rounded-full" };

/** Who a row is about: an agent or a person by its letter, a session by its harness, a group, a room. */
export function Face({
  face,
  size = "md",
}: {
  face: RowFace;
  size?: "sm" | "md";
}) {
  const [muted, warm] = useCSSVariable([
    "--color-muted-foreground",
    "--color-human-foreground",
  ]).map(String);
  if (face.kind === "actor")
    return (
      <ActorMark kind={face.actor.kind} name={face.actor.name} size={size} />
    );
  if (face.kind === "harness")
    return (
      <HarnessMark
        harness={face.harness}
        quiet={face.outside}
        size={size === "sm" ? 18 : 22}
        className={cn(
          size === "sm" ? "size-7 rounded-[8.5px]" : "size-9 rounded-[11px]",
          !face.outside && "bg-foreground/6",
        )}
      />
    );
  const live = face.kind === "meeting";
  const Icon = live ? PhoneIcon : UsersIcon;
  return (
    <View
      className={cn(
        "items-center justify-center",
        boxes[size],
        live ? "bg-human/18" : "bg-foreground/7",
      )}
    >
      <Icon
        color={live ? warm : muted}
        size={size === "sm" ? 14 : 17}
        strokeWidth={1.8}
      />
    </View>
  );
}

/** Where a row leads. */
export const rowHref = (row: ListRow): Href =>
  row.meeting
    ? `/meetings?room=${row.meeting.id}`
    : row.conversation
      ? `/chat/${row.conversation.id}`
      : row.native
        ? {
            pathname: "/native/[id]",
            params: {
              id: row.native.id,
              title: row.title,
              harness: row.native.harness,
              folder: row.native.workspace,
            },
          }
        : `/session/${row.session!.id}`;

/** What stands at a row's end: how its session is, what is new, or when it last moved. */
function End({ row }: { row: ListRow }) {
  if (row.meeting)
    return (
      <Text className="text-[14px] font-medium text-agent-foreground">
        Join
      </Text>
    );
  if (row.unread)
    return (
      <Text
        accessibilityLabel={`${row.unread} new`}
        className="text-[14px] font-semibold text-attention"
      >
        {row.unread > 99 ? "99+" : row.unread}
      </Text>
    );
  return row.state !== "idle" && row.state !== "live" ? (
    <StateMark state={row.state} />
  ) : row.at ? (
    <Text className="text-[12.5px] text-faint">{rowTime(row.at)}</Text>
  ) : null;
}

function WorkingLine({ session }: { session: ChatSession }) {
  return rowLine(
    { ...session, summary: useSessionSummary(session) },
    "running",
  );
}

function Body({
  row,
  lines,
  now,
}: {
  row: ListRow;
  lines: DayLines;
  now: number;
}) {
  return (
    <View
      className="bg-background pr-4"
      style={{ paddingStart: 16 + Math.min(row.depth, 3) * 22 }}
    >
      <View className="min-h-15 flex-row items-center gap-3 pt-2">
        <Face face={row.face} />
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-center gap-x-3">
            <Text
              numberOfLines={1}
              className={cn(
                "min-w-[45%] flex-1 text-[16px]",
                row.strong ? "font-semibold" : "font-medium",
              )}
            >
              {row.title}
            </Text>
            <End row={row} />
          </View>
          <Text
            numberOfLines={1}
            className={cn(
              "text-[14px] text-muted-foreground",
              row.tone === "asks" && "text-attention",
              row.tone === "failed" && row.strong && "text-destructive",
            )}
          >
            {row.session &&
            row.state === "running" &&
            !row.asks &&
            row.session.last_error !== "signed_out" ? (
              <WorkingLine session={row.session} />
            ) : (
              row.line
            )}
          </Text>
        </View>
      </View>
      <DayTrack
        now={now}
        className="ml-12"
        strokes={
          row.meeting
            ? [{ kind: "meeting", from: row.meeting.started_at, to: null }]
            : row.session && lines.sessions[row.session.id]
        }
        people={row.meeting?.participants.length}
        said={
          row.conversation && !row.meeting
            ? lines.chats[row.conversation.id]
            : undefined
        }
        unread={row.unread}
      />
    </View>
  );
}

interface RowProps {
  row: ListRow;
  lines: DayLines;
  now: number;
  /** Shows or folds the sessions it started. */
  toggle?: () => void;
}

function SessionLine(props: RowProps) {
  const session = props.row.session!;
  const { chat } = useSession();
  const menu = useSessionMenu(session);
  const change = (to: { pinned?: boolean; archived?: boolean }) =>
    void chat.updateSession(session.id, to).catch(() => {});
  return (
    <Line
      {...props}
      menu={[
        {
          title: "Put on the home",
          icon: "layout-grid",
          onPress: () => myHome.put("session", "m", session.id),
        },
        { divider: true },
        ...menu,
      ]}
      actions={[
        ...(props.row.strong && !props.row.asks
          ? [
              {
                icon: "check",
                label: "Seen",
                onPress: () =>
                  chat.markSeen(session.id, session.output_at ?? Date.now()),
              },
            ]
          : [
              {
                icon: session.pinned_at ? "pin-off" : "pin",
                label: session.pinned_at ? "Unpin" : "Pin",
                onPress: () => change({ pinned: !session.pinned_at }),
              },
            ]),
        {
          icon: session.archived_at ? "archive-restore" : "archive",
          label: session.archived_at ? "Put back" : "Archive",
          onPress: () => change({ archived: !session.archived_at }),
        },
      ]}
    />
  );
}

function ChatLine(props: RowProps) {
  const { chat, actors } = useSession();
  const router = useRouter();
  const conversation = props.row.conversation!;
  const { meeting } = props.row;
  const pause = {
    icon: conversation.paused ? "play" : "pause",
    onPress: () =>
      void chat.pause(conversation, !conversation.paused).catch(() => {}),
  };
  const agents = agentMembers(conversation, actors).length > 0;
  return (
    <Line
      {...props}
      menu={[
        {
          title: "Put on the home",
          icon: "layout-grid",
          onPress: () => myHome.put("chat", "m", conversation.id),
        },
        // A live meeting's row leads into its room: its chat alone is here.
        ...(meeting
          ? [
              {
                title: "Open",
                icon: "message-square",
                onPress: () => router.push(`/chat/${conversation.id}`),
              },
            ]
          : []),
        {
          title: meeting ? "Join" : "Meet",
          icon: "phone",
          onPress: () =>
            router.push(
              meeting
                ? `/meetings?room=${meeting.id}`
                : `/meetings?chat=${conversation.id}`,
            ),
        },
        ...(agents
          ? [
              {
                title: conversation.paused
                  ? "Let the agents go on"
                  : "Pause the agents",
                ...pause,
              },
            ]
          : []),
      ]}
      actions={[
        ...(props.row.unread
          ? [
              {
                icon: "check",
                label: "Read",
                onPress: () =>
                  chat.markRead(conversation.id, conversation.last_seq),
              },
            ]
          : []),
        ...(agents
          ? [{ label: conversation.paused ? "Go on" : "Pause", ...pause }]
          : []),
      ]}
    />
  );
}

function Line({
  row,
  lines,
  now,
  toggle,
  menu,
  actions,
}: RowProps & { menu: MenuEntry[]; actions: RowAction[] }) {
  const faint = String(useCSSVariable("--color-faint"));
  const line = (
    <MenuLink
      href={rowHref(row)}
      label={row.title}
      menu={menu}
      actions={actions}
      className="active:opacity-60"
    >
      <Body row={row} lines={lines} now={now} />
    </MenuLink>
  );
  return (
    <View>
      {actions.length ? <SwipeRow actions={actions}>{line}</SwipeRow> : line}
      {row.started && toggle ? (
        <Pressable
          onPress={toggle}
          accessibilityRole="button"
          accessibilityState={{ expanded: row.started.open }}
          accessibilityLabel={`${row.started.count} started by ${row.title}`}
          className="ml-15 min-h-8 flex-row items-center gap-1.5 self-start pr-4 active:opacity-60"
        >
          <View
            style={{
              transform: [{ rotate: row.started.open ? "90deg" : "0deg" }],
            }}
          >
            <ChevronRightIcon
              style={row.started.open ? undefined : mirror}
              color={faint}
              size={14}
              strokeWidth={2}
            />
          </View>
          <Text className="shrink text-[13px] text-faint">
            {row.started.count} started by it
          </Text>
          {row.started.open ? null : (
            <StateMark state={row.started.state} size={13} />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

/** One row of the list, as its kind acts: opened, held for its menu, swiped for what is done most. */
export const ConversationRow = memo(function ConversationRow(props: RowProps) {
  return props.row.session ? (
    <SessionLine {...props} />
  ) : props.row.conversation ? (
    <ChatLine {...props} />
  ) : (
    <Line {...props} menu={[]} actions={[]} />
  );
});
