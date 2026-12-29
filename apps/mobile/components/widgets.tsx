import { Link, useRouter } from "expo-router";
import { Coming } from "@/components/coming";
import { ExtensionView, pieceIcon } from "@/components/extension-view";
import type { Href } from "expo-router";
import {
  ActivityIcon,
  ArrowUpIcon,
  BellRingIcon,
  BotIcon,
  CalendarDaysIcon,
  CheckIcon,
  CircleIcon,
  GaugeIcon,
  GitBranchIcon,
  ListTodoIcon,
  LoaderIcon,
  MailIcon,
  MessageSquareIcon,
  PhoneIcon,
  StickyNoteIcon,
  UsersIcon,
  XIcon,
  ZapIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, TextInput, useWindowDimensions, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  folderName,
  memberTone,
  newId,
  plainLine,
  questionAnswer,
  questionsOf,
  rowTime,
  runAction,
  sessionName,
  useDayLines,
  useMeetings,
  useMessages,
  useSessionSummary,
  useSessionPreview,
  waitingRows,
  useUiPieces,
  useExtensionRead,
} from "@zerolux/chat";
import type {
  Actor,
  Chat,
  ChatSession,
  ListRow,
  Stroke,
  HomeItem,
} from "@zerolux/chat";
import { DayTrack } from "@/components/day-track";
import { Face, rowHref } from "@/components/list-row";
import { ActorMark } from "@/components/member";
import { PlanLines } from "@/components/plan";
import { StateMark } from "@/components/state-mark";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { myHome } from "@/src/home-items";
import type { PhoneSize, ShownItem } from "@/src/home-items";

/** What the widgets draw from. */
export interface HomeData {
  chat: Chat;
  actors: Actor[];
  me: Actor;
  /** Unsent inputs survive a widget scrolling out of the list. */
  drafts: Map<string, string>;
  /** Puts words in the box below, ready to go. */
  say: (words: string) => void;
}
export interface WidgetKind {
  id: string;
  title: string;
  about: string;
  icon: LucideIcon;
  /** The extension it comes from: it is there while the extension is. */
  from?: string;
  sizes: PhoneSize[];
  /** It follows one of these, chosen as it is added. */
  of?: "session" | "chat";
  /** Where its title leads. */
  to?: Href;
  name?: (item: HomeItem, home: HomeData) => string;
  body: (item: ShownItem, home: HomeData) => ReactNode;
}

const Nothing = ({ children }: { children: ReactNode }) => (
  <Text className="px-4 pt-1 pb-4 text-[14.5px] text-faint">{children}</Text>
);
/** More than fit: where the rest is. */
const Rest = ({ count, to }: { count: number; to: Href }) =>
  count > 0 ? (
    <Link href={to} asChild>
      <Pressable
        accessibilityRole="link"
        className="min-h-10 justify-center px-4 active:opacity-60"
      >
        <Text className="text-[14px] text-muted-foreground">{count} more</Text>
      </Pressable>
    </Link>
  ) : null;

/** What stands in a widget until what it reads is there, or why it is not. */
const Unread = ({ failed }: { failed?: string }) =>
  failed ? <Nothing>{failed}</Nothing> : <Coming rows={2} />;

/* ---------- what waits, what works ---------- */

/** What one can do about something that waits, without opening it. */
function Answers({ row, chat }: { row: ListRow; chat: Chat }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    void Haptics.selectionAsync();
    work()
      .catch(() => {})
      .finally(() => setBusy(false));
  };
  const { asks } = row;
  const open = () => router.push(rowHref(row));
  if (asks?.kind === "permission")
    return (
      <>
        <Button
          size="sm"
          accessibilityState={{ busy }}
          disabled={busy}
          onPress={() =>
            run(() => chat.decide(asks.id, "allow", { scope: "once" }))
          }
        >
          <Text>Allow once</Text>
        </Button>
        <Button
          size="sm"
          variant="outline"
          accessibilityState={{ busy }}
          disabled={busy}
          onPress={() => run(() => chat.decide(asks.id, "deny", {}))}
        >
          <Text>Deny</Text>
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
          size="sm"
          variant="outline"
          accessibilityState={{ busy }}
          disabled={busy}
          onPress={() => {
            const chosen = questionAnswer(
              questions,
              { [only.id]: [option.label] },
              {},
            );
            if (typeof chosen !== "string")
              run(() => chat.answer(asks.id, chosen));
          }}
        >
          <Text>{option.label}</Text>
        </Button>
      ))
    ) : (
      <Button size="sm" onPress={open}>
        <Text>Answer</Text>
      </Button>
    );
  }
  if (row.meeting || row.session?.last_error === "signed_out")
    return (
      <Button size="sm" variant="outline" onPress={open}>
        <Text>{row.meeting ? "Join" : "Sign in"}</Text>
      </Button>
    );
  return null;
}
const answered = (row: ListRow) =>
  !!row.asks || !!row.meeting || row.session?.last_error === "signed_out";

function ForYou({ home, size }: { home: HomeData; size: PhoneSize }) {
  const { chat, actors, me } = home;
  const { meetings } = useMeetings(true);
  const muted = String(useCSSVariable("--color-muted-foreground"));
  const rows = waitingRows(chat, actors, me.id, meetings);
  const most = size === "l" ? 8 : 3;
  if (!rows.length) return <Nothing>Nothing waits for you.</Nothing>;
  return (
    <>
      {rows.slice(0, most).map((row) => (
        <View key={row.key} className="gap-2.5 px-4 py-2">
          <View className="flex-row items-center gap-3">
            <Link href={rowHref(row)} asChild>
              <Pressable
                accessibilityRole="link"
                className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-60"
              >
                <Face face={row.face} />
                <View className="min-w-0 flex-1 gap-0.5">
                  <View className="flex-row items-baseline gap-2">
                    <Text
                      numberOfLines={1}
                      className="flex-1 text-[15.5px] font-medium"
                    >
                      {row.title}
                    </Text>
                    {row.at ? (
                      <Text className="text-[12.5px] text-faint">
                        {rowTime(row.at)}
                      </Text>
                    ) : null}
                  </View>
                  <Text
                    numberOfLines={row.asks ? 2 : 1}
                    className={cn(
                      "text-[14px] leading-[19px] text-muted-foreground",
                      row.asks && "text-attention",
                      row.tone === "failed" && "text-destructive",
                    )}
                  >
                    {row.line}
                  </Text>
                </View>
              </Pressable>
            </Link>
            {answered(row) ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${row.title}: seen`}
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (row.session)
                    chat.markSeen(
                      row.session.id,
                      row.session.output_at ?? Date.now(),
                    );
                  else
                    chat.markRead(
                      row.conversation!.id,
                      row.conversation!.last_seq,
                    );
                }}
                className="size-9 items-center justify-center rounded-full active:bg-accent"
              >
                <CheckIcon color={muted} size={19} strokeWidth={1.8} />
              </Pressable>
            )}
          </View>
          {answered(row) ? (
            <View className="ml-12 flex-row flex-wrap gap-2 pb-1">
              <Answers row={row} chat={chat} />
            </View>
          ) : null}
        </View>
      ))}
      <Rest count={rows.length - most} to="/conversations" />
      <View className="h-2" />
    </>
  );
}

/** Only this preview follows the session. A widget needs no pages of its record. */
function Preview({
  session,
  chat,
  lines = 1,
  fallback,
}: {
  session: ChatSession;
  chat: Chat;
  lines?: number;
  fallback?: string;
}) {
  const { live, step } = useSessionPreview(session.id, chat.live);
  const words = live?.text.trim();
  const latest = useSessionSummary(words ? undefined : session);
  const text = words || latest?.trim() || "";
  const output = live?.kind === "output";
  if (lines > 1)
    return (
      <>
        <Text
          numberOfLines={lines}
          className={cn(
            "text-[15px] leading-[21px]",
            output &&
              "font-mono text-[12.5px] leading-[18px] text-muted-foreground",
          )}
        >
          {output ? text.slice(-420) : plainLine(text) || fallback}
        </Text>
        {session.activity === "working" && step ? (
          <Text
            numberOfLines={1}
            className="font-mono text-[12.5px] text-faint"
          >
            {step}
          </Text>
        ) : null}
      </>
    );
  const plain = !output && text;
  return (
    <Text
      numberOfLines={1}
      className={cn(
        "text-[14px] text-muted-foreground",
        !plain && "font-mono text-[12.5px]",
      )}
    >
      {plain
        ? plainLine(text)
        : (step ?? (text.split("\n").at(-1) || "Thinking"))}
    </Text>
  );
}

function AtWork({ home, size }: { home: HomeData; size: PhoneSize }) {
  const { chat, actors } = home;
  const asking = new Set(
    chat.approvals
      .filter((a) => a.status === "pending")
      .map((a) => a.session_id),
  );
  const working = chat.sessions
    .filter(
      (s) => !s.archived_at && s.activity === "working" && !asking.has(s.id),
    )
    .sort((a, b) => a.created_at - b.created_at);
  const most = size === "l" ? 8 : 3;
  if (!working.length) return <Nothing>Nobody is working now.</Nothing>;
  return (
    <>
      {working.slice(0, most).map((session) => {
        const agent = actors.find((a) => a.id === session.actor_id);
        return (
          <Link key={session.id} href={`/session/${session.id}`} asChild>
            <Pressable
              accessibilityRole="link"
              className="flex-row items-center gap-3 px-4 py-2 active:opacity-60"
            >
              <Face
                face={
                  agent
                    ? { kind: "actor", actor: agent }
                    : { kind: "harness", harness: session.harness }
                }
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text numberOfLines={1} className="text-[15.5px] font-medium">
                  {session.title || sessionName(session, actors)}
                </Text>
                <Preview session={session} chat={chat} />
              </View>
              <StateMark state="running" />
            </Pressable>
          </Link>
        );
      })}
      <Rest count={working.length - most} to="/conversations" />
      <View className="h-2" />
    </>
  );
}

/* ---------- one of them, followed ---------- */
function useWidgetInput(drafts: Map<string, string>, id: string) {
  const [text, setText] = useState(() => drafts.get(id) ?? "");
  const change = (next: string) => {
    if (next) drafts.set(id, next);
    else drafts.delete(id);
    setText(next);
  };
  return [text, change] as const;
}

function Reply({
  drafts,
  id,
  to,
  send,
}: {
  drafts: Map<string, string>;
  id: string;
  to: string;
  send: (text: string) => void;
}) {
  const [text, setText] = useWidgetInput(drafts, id);
  const [faint, ink] = useCSSVariable([
    "--color-faint",
    "--color-foreground",
  ]).map(String);
  const go = () => {
    if (!text.trim()) return;
    send(text.trim());
    setText("");
  };
  return (
    <View className="mx-3 mt-1 mb-3 flex-row items-center rounded-[13px] bg-foreground/6 pr-1.5 pl-3.5">
      <TextInput
        accessibilityLabel={`Write to ${to}`}
        placeholder={`Write to ${to}`}
        placeholderTextColor={faint}
        value={text}
        onChangeText={setText}
        onSubmitEditing={go}
        returnKeyType="send"
        className="min-h-10 flex-1 font-sans text-[15px] text-foreground"
      />
      {text.trim() ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          onPress={go}
          className="size-8 items-center justify-center"
        >
          <ArrowUpIcon color={ink} size={19} strokeWidth={2} />
        </Pressable>
      ) : null}
    </View>
  );
}

function FollowedSession({ item, home }: { item: HomeItem; home: HomeData }) {
  const { chat, actors } = home;
  const session = chat.sessions.find((s) => s.id === item.of);
  if (!session) return <Nothing>The session is gone.</Nothing>;
  return (
    <>
      <Link href={`/session/${session.id}`} asChild>
        <Pressable
          accessibilityRole="link"
          className="gap-1.5 px-4 pb-2.5 active:opacity-60"
        >
          <Preview
            session={session}
            chat={chat}
            fallback={sessionName(session, actors)}
            lines={item.size === "l" ? 10 : 4}
          />
        </Pressable>
      </Link>
      <Reply
        drafts={home.drafts}
        id={item.id}
        to={sessionName(session, actors)}
        send={(text) => void chat.input(session.id, text).catch(() => {})}
      />
    </>
  );
}

function FollowedChat({ item, home }: { item: HomeItem; home: HomeData }) {
  const conversation = home.chat.conversations.find((c) => c.id === item.of);
  return conversation ? (
    <Said item={item} home={home} conversation={conversation} />
  ) : (
    <Nothing>The chat is gone.</Nothing>
  );
}
function Said({
  item,
  home,
  conversation,
}: {
  item: HomeItem;
  home: HomeData;
  conversation: Chat["conversations"][number];
}) {
  const { messages } = useMessages(home.chat, conversation);
  return (
    <>
      <Link href={`/chat/${conversation.id}`} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={
            messages.length ? undefined : conversation.title || "Chat"
          }
          className="gap-2.5 px-4 pb-2.5 active:opacity-60"
        >
          {messages.slice(item.size === "l" ? -6 : -3).map((message) => {
            const who = home.actors.find((a) => a.id === message.author_id);
            return (
              <View key={message.id} className="flex-row gap-2.5">
                <ActorMark
                  kind={who?.kind ?? "human"}
                  name={who?.name ?? "?"}
                  size="xs"
                />
                <Text
                  numberOfLines={2}
                  className="min-w-0 flex-1 text-[14.5px] leading-5 text-muted-foreground"
                >
                  <Text className="text-[14.5px] font-medium">
                    {who?.name}{" "}
                  </Text>
                  {plainLine(message.text)}
                </Text>
              </View>
            );
          })}
        </Pressable>
      </Link>
      <Reply
        drafts={home.drafts}
        id={item.id}
        to={conversation.title}
        send={(text) =>
          void home.chat.send(conversation, { id: newId(), text })
        }
      />
    </>
  );
}

/* ---------- the team and the day ---------- */
function Team({ home, size }: { home: HomeData; size: PhoneSize }) {
  const { chat, actors, me } = home;
  const small = size === "s";
  const { fontScale } = useWindowDimensions();
  return (
    <View className="flex-row flex-wrap px-2 pb-3">
      {actors
        .filter((a) => !a.archived)
        .slice(0, small ? 6 : 10)
        .map((a) => {
          const tone = memberTone(a, me.id, chat);
          return (
            <Link key={a.id} href={`/member/${a.id}`} asChild>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={a.name}
                style={{
                  width: fontScale > 1.3 ? "50%" : small ? "33.33%" : "20%",
                }}
                className="items-center gap-1 py-1.5 active:opacity-60"
              >
                <View
                  className={cn(
                    (tone === "off" || tone === "idle") && "opacity-45",
                  )}
                >
                  <ActorMark
                    kind={a.kind}
                    name={a.name}
                    tone={tone === "idle" ? "off" : tone}
                  />
                </View>
                <Text
                  numberOfLines={fontScale > 1.3 ? undefined : 1}
                  className="text-[12.5px]"
                >
                  {a.name}
                </Text>
              </Pressable>
            </Link>
          );
        })}
    </View>
  );
}

function Today({ home }: { home: HomeData }) {
  const { chat, actors } = home;
  const { lines, now } = useDayLines(chat);
  const lanes = actors
    .map((actor) => ({
      actor,
      strokes: chat.sessions
        .filter((s) =>
          s.actor_id
            ? s.actor_id === actor.id
            : actor.kind === "human" && s.owner_id === actor.id,
        )
        .flatMap((s): Stroke[] => lines.sessions[s.id] ?? [])
        .sort((a, b) => a.from - b.from),
    }))
    .filter(({ strokes }) => strokes.length)
    .slice(0, 6);
  if (!lanes.length) return <Nothing>Nothing happened yet today.</Nothing>;
  return (
    <Link href="/people?view=activity" asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Activity"
        className="gap-2 px-4 pb-4 active:opacity-60"
      >
        {lanes.map(({ actor, strokes }) => (
          <View key={actor.id} className="flex-row items-center">
            <Text
              numberOfLines={1}
              className="w-1/3 text-[14px] text-muted-foreground"
            >
              {actor.name}
            </Text>
            <DayTrack
              strokes={strokes}
              now={now}
              height={18}
              className="flex-1"
            />
          </View>
        ))}
      </Pressable>
    </Link>
  );
}

const page = (extension: string, name: string): Href => ({
  pathname: "/piece",
  params: { extension, name, space: "page" },
});
const MAIL = "zerolux.mail";
const TASKS = "zerolux.projects";

interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  all_day: boolean;
}
function Calendar({ size }: { size: PhoneSize }) {
  const now = Date.now();
  const { data, failed } = useExtensionRead<{ events: CalendarEvent[] }>(
    MAIL,
    "events",
    {
      from: new Date(new Date().setMinutes(0, 0, 0)).toISOString(),
      to: new Date(
        new Date().setMinutes(0, 0, 0) + 7 * 86_400_000,
      ).toISOString(),
    },
  );
  const events = (data?.events ?? [])
    .filter((one) => Date.parse(one.end) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, size === "l" ? 7 : 3);
  if (!data) return <Unread failed={failed} />;
  if (!events.length) return <Nothing>Nothing this week.</Nothing>;
  return (
    <Link href={page(MAIL, "calendar")} asChild>
      <Pressable
        accessibilityRole="link"
        className="gap-2.5 px-4 pb-4 active:opacity-60"
      >
        {events.map((one, i) => (
          <View key={one.id} className="flex-row items-center gap-2.5">
            <View
              className={cn(
                "h-8 w-[3px] rounded-full bg-foreground/20",
                i === 0 && "bg-agent",
              )}
            />
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1} className="text-[14.5px]">
                {one.title}
              </Text>
              <Text numberOfLines={1} className="text-[12.5px] text-faint">
                {[
                  new Date(one.start).toDateString() ===
                  new Date().toDateString()
                    ? undefined
                    : new Date(one.start).toLocaleDateString(undefined, {
                        weekday: "short",
                      }),
                  one.all_day
                    ? "All day"
                    : new Date(one.start).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      }),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </Text>
            </View>
          </View>
        ))}
      </Pressable>
    </Link>
  );
}

interface Task {
  id: string;
  title: string;
  status: string;
  assignee: string | null;
  due: string | null;
}
function Tasks({ home, size }: { home: HomeData; size: PhoneSize }) {
  const router = useRouter();
  const { data, failed, again } = useExtensionRead<{ tasks: Task[] }>(
    TASKS,
    "tasks",
    {},
  );
  const [gone, setGone] = useState<string[]>([]);
  const [faint, live, ok] = useCSSVariable([
    "--color-faint",
    "--color-agent",
    "--color-success",
  ]).map(String);
  const order = ["in_progress", "in_review", "todo"];
  const tasks = (data?.tasks ?? [])
    .filter((one) => order.includes(one.status))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const most = size === "l" ? 9 : 4;
  if (!data) return <Unread failed={failed} />;
  if (!tasks.length) return <Nothing>Nothing to do.</Nothing>;
  return (
    <>
      {tasks.slice(0, most).map((one) => {
        const who = home.actors.find((a) => a.id === one.assignee);
        const done = gone.includes(one.id);
        const Icon = done
          ? CheckIcon
          : one.status === "in_progress"
            ? LoaderIcon
            : CircleIcon;
        return (
          <View
            key={one.id}
            className="min-h-11 flex-row items-center pr-4 pl-2"
          >
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={`${one.title}: done`}
              accessibilityState={{ checked: done }}
              onPress={() => {
                void Haptics.selectionAsync();
                setGone([...gone, one.id]);
                void runAction(TASKS, "update_task", {
                  id: one.id,
                  status: "done",
                }).then(() => setTimeout(again, 700));
              }}
              className="size-10 items-center justify-center active:opacity-60"
            >
              <Icon
                color={done ? ok : one.status === "in_progress" ? live : faint}
                size={18}
                strokeWidth={1.8}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(page(TASKS, "projects"))}
              className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-60"
            >
              <Text
                numberOfLines={1}
                className={cn(
                  "flex-1 text-[15px]",
                  done && "text-faint line-through",
                )}
              >
                {one.title}
              </Text>
              {one.due ? (
                <Text className="text-[12.5px] text-faint">
                  {new Date(one.due).toLocaleDateString(undefined, {
                    day: "numeric",
                    month: "short",
                  })}
                </Text>
              ) : null}
              {who ? (
                <ActorMark kind={who.kind} name={who.name} size="xs" />
              ) : null}
            </Pressable>
          </View>
        );
      })}
      <Rest count={tasks.length - most} to={page(TASKS, "projects")} />
      <View className="h-2" />
    </>
  );
}

interface MailThread {
  id: string;
  subject: string;
  date: number;
  unread: boolean;
  participants: { name: string }[];
}
function Mail({ size }: { size: PhoneSize }) {
  const { data, failed } = useExtensionRead<{ threads?: MailThread[] }>(
    MAIL,
    "threads",
    {
      folder: "inbox",
    },
  );
  const threads = data?.threads ?? [];
  if (!data) return <Unread failed={failed} />;
  if (!threads.length) return <Nothing>No mail.</Nothing>;
  return (
    <Link href={page(MAIL, "mail")} asChild>
      <Pressable
        accessibilityRole="link"
        className="gap-3 px-4 pb-4 active:opacity-60"
      >
        {threads.slice(0, size === "l" ? 7 : 3).map((one) => (
          <View key={one.id} className="flex-row items-start gap-2.5">
            <View
              className={cn(
                "mt-1.5 size-2 rounded-full",
                one.unread && "bg-human",
              )}
            />
            <View className="min-w-0 flex-1">
              <View className="flex-row items-baseline gap-2">
                <Text
                  numberOfLines={1}
                  className={cn(
                    "flex-1 text-[15px]",
                    one.unread ? "font-medium" : "text-muted-foreground",
                  )}
                >
                  {one.participants[0]?.name}
                </Text>
                <Text className="text-[12.5px] text-faint">
                  {rowTime(one.date)}
                </Text>
              </View>
              <Text
                numberOfLines={1}
                className="text-[14px] text-muted-foreground"
              >
                {one.subject}
              </Text>
            </View>
          </View>
        ))}
      </Pressable>
    </Link>
  );
}

function Changes({ item, home }: { item: HomeItem; home: HomeData }) {
  const session = home.chat.sessions.find((s) => s.id === item.of);
  const faint = String(useCSSVariable("--color-faint"));
  const { data, failed } = useExtensionRead<{
    branch?: { name: string } | string;
    changes?: { path: string; added?: number; removed?: number }[];
  }>("zerolux.git", "status", { session_id: item.of });
  if (!session) return <Nothing>The session is gone.</Nothing>;
  if (!data) return <Unread failed={failed} />;
  const branch =
    typeof data.branch === "string" ? data.branch : data.branch?.name;
  return (
    <Link href={`/session/${session.id}`} asChild>
      <Pressable
        accessibilityRole="link"
        className="gap-2 px-4 pb-4 active:opacity-60"
      >
        <View className="flex-row items-center gap-1.5">
          <GitBranchIcon color={faint} size={14} strokeWidth={1.8} />
          <Text className="flex-1 text-[13px] text-faint">
            {[folderName(session.workspace), branch].filter(Boolean).join(", ")}
          </Text>
        </View>
        {(data?.changes ?? [])
          .slice(0, item.size === "l" ? 9 : 4)
          .map((one) => (
            <View key={one.path} className="flex-row items-center gap-3">
              <Text numberOfLines={1} className="flex-1 text-[14.5px]">
                {one.path.split("/").at(-1)}
              </Text>
              <Text className="font-mono text-[12.5px] text-success">
                +{one.added ?? 0}
              </Text>
              <Text className="font-mono text-[12.5px] text-destructive">
                −{one.removed ?? 0}
              </Text>
            </View>
          ))}
      </Pressable>
    </Link>
  );
}

/* ---------- one's own ---------- */
const starts = [
  "What changed since yesterday, and what waits for me?",
  "Look at the open tasks and tell me which one to start with",
  "Run the tests and repair what fails",
];
function Starts({ item, home }: { item: HomeItem; home: HomeData }) {
  const mine: string[] = item.text ? JSON.parse(item.text) : starts;
  const [adding, setAdding] = useWidgetInput(home.drafts, item.id);
  const faint = String(useCSSVariable("--color-faint"));
  const keep = (next: string[]) =>
    myHome.change(item.id, { text: JSON.stringify(next) });
  return (
    <View className="pb-2">
      {mine.map((words) => (
        <View key={words} className="min-h-11 flex-row items-center pl-4">
          <Pressable
            accessibilityRole="button"
            onPress={() => home.say(words)}
            className="min-w-0 flex-1 py-2 active:opacity-60"
          >
            <Text numberOfLines={2} className="text-[15px] leading-5">
              {words}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Forget ${words}`}
            onPress={() => keep(mine.filter((one) => one !== words))}
            className="size-11 items-center justify-center active:opacity-60"
          >
            <XIcon color={faint} size={16} strokeWidth={1.8} />
          </Pressable>
        </View>
      ))}
      <TextInput
        accessibilityLabel="What to start with"
        placeholder="Add one of your own"
        placeholderTextColor={faint}
        value={adding}
        onChangeText={setAdding}
        returnKeyType="done"
        onSubmitEditing={() => {
          if (!adding.trim()) return;
          keep([...mine, adding.trim()]);
          setAdding("");
        }}
        className="min-h-11 px-4 font-sans text-[15px] text-foreground"
      />
    </View>
  );
}

function Note({ item }: { item: HomeItem }) {
  const [text, setText] = useState(item.text ?? "");
  const faint = String(useCSSVariable("--color-faint"));
  return (
    <TextInput
      accessibilityLabel="Note"
      multiline
      placeholder="Write it down"
      placeholderTextColor={faint}
      value={text}
      onChangeText={(next) => {
        setText(next);
        myHome.change(item.id, { text: next });
      }}
      style={{
        minHeight: item.size === "l" ? 190 : 96,
        textAlignVertical: "top",
      }}
      className="px-4 pb-4 font-sans text-[15px] leading-[21px] text-foreground"
    />
  );
}

function Rooms({ home }: { home: HomeData }) {
  const { meetings } = useMeetings(true);
  const router = useRouter();
  const [meeting] = meetings;
  return (
    <View className="flex-1 justify-between gap-3 px-4 pb-4">
      {meeting ? (
        <View className="gap-2.5">
          <Text numberOfLines={1} className="text-[15.5px] font-medium">
            {meeting.title}
          </Text>
          <View className="flex-row gap-1">
            {meeting.participants.slice(0, 4).map((id) => {
              const who = home.actors.find((a) => a.id === id);
              return who ? (
                <ActorMark key={id} kind={who.kind} name={who.name} size="sm" />
              ) : null;
            })}
          </View>
        </View>
      ) : (
        <Text className="text-[14.5px] text-faint">Nobody is meeting.</Text>
      )}
      <Button
        size="sm"
        variant={meeting ? "default" : "outline"}
        onPress={() =>
          router.push(meeting ? `/meetings?room=${meeting.id}` : "/meetings")
        }
        className="self-start"
      >
        <Text>{meeting ? "Join" : "Start one"}</Text>
      </Button>
    </View>
  );
}

/** Everything that can stand on the home, in the order it is offered. */
const own: WidgetKind[] = [
  {
    id: "you",
    title: "For you",
    about: "What waits for you, answered from here",
    icon: BellRingIcon,
    sizes: ["m", "l"],
    body: (item, home) => <ForYou home={home} size={item.size} />,
  },
  {
    id: "working",
    title: "Working now",
    about: "Who is at work, and on what",
    icon: BotIcon,
    sizes: ["m", "l"],
    body: (item, home) => <AtWork home={home} size={item.size} />,
  },
  {
    id: "today",
    title: "Today",
    about: "What everyone did, on one line of time",
    icon: ActivityIcon,
    sizes: ["m"],
    to: "/people?view=activity",
    body: (_, home) => <Today home={home} />,
  },
  {
    id: "team",
    title: "Team",
    about: "Who is here, people and agents",
    icon: UsersIcon,
    sizes: ["s", "m"],
    to: "/people",
    body: (item, home) => <Team home={home} size={item.size} />,
  },
  {
    id: "session",
    title: "A session",
    about: "Follow one as it works, and write to it",
    icon: BotIcon,
    sizes: ["m", "l"],
    of: "session",
    name: (item, home) => {
      const s = home.chat.sessions.find((one) => one.id === item.of);
      return s ? s.title || sessionName(s, home.actors) : "A session";
    },
    body: (item, home) => <FollowedSession item={item} home={home} />,
  },
  {
    id: "chat",
    title: "A chat",
    about: "Keep one in sight, and write in it",
    icon: MessageSquareIcon,
    sizes: ["m", "l"],
    of: "chat",
    name: (item, home) =>
      home.chat.conversations.find((c) => c.id === item.of)?.title ?? "A chat",
    body: (item, home) => <FollowedChat item={item} home={home} />,
  },
  {
    id: "rooms",
    title: "Meetings",
    about: "Who is meeting now, and a room of your own",
    icon: PhoneIcon,
    sizes: ["s", "m"],
    to: "/meetings",
    body: (_, home) => <Rooms home={home} />,
  },
  {
    id: "starts",
    title: "Start with",
    about: "What you often ask, ready to send",
    icon: ZapIcon,
    sizes: ["m"],
    body: (item, home) => <Starts item={item} home={home} />,
  },
  {
    id: "note",
    title: "Note",
    about: "Something to keep in mind",
    icon: StickyNoteIcon,
    sizes: ["s", "m", "l"],
    body: (item) => <Note item={item} />,
  },
  {
    id: "plans",
    title: "Plans",
    about: "How much of each plan is used",
    icon: GaugeIcon,
    sizes: ["m"],
    to: "/usage",
    body: () => <PlanLines />,
  },
  {
    id: "tasks",
    title: "Tasks",
    about: "What is being done and what comes next",
    icon: ListTodoIcon,
    from: TASKS,
    sizes: ["m", "l"],
    to: page(TASKS, "projects"),
    body: (item, home) => <Tasks home={home} size={item.size} />,
  },
  {
    id: "mail",
    title: "Inbox",
    about: "The latest mail, the unread first",
    icon: MailIcon,
    from: MAIL,
    sizes: ["m", "l"],
    to: page(MAIL, "mail"),
    body: (item) => <Mail size={item.size} />,
  },
  {
    id: "calendar",
    title: "Calendar",
    about: "What comes next",
    icon: CalendarDaysIcon,
    from: MAIL,
    sizes: ["s", "m", "l"],
    to: page(MAIL, "calendar"),
    body: (item) => <Calendar size={item.size} />,
  },
  {
    id: "changes",
    title: "Changes",
    about: "What a session changed in its folder",
    icon: GitBranchIcon,
    from: "zerolux.git",
    sizes: ["m", "l"],
    of: "session",
    name: (item, home) =>
      home.chat.sessions.find((s) => s.id === item.of)?.title ?? "Changes",
    body: (item, home) => <Changes item={item} home={home} />,
  },
];
/** The widgets there are: the app's own, and those the extensions that are on bring. */
export function useWidgetKinds(kernel: string): WidgetKind[] {
  const pieces = useUiPieces("home", kernel);
  return useMemo(
    () => [
      ...own,
      ...pieces.map((piece): WidgetKind => ({
        id: `${piece.extension}/${piece.name}`,
        title: piece.title,
        about: "",
        icon: pieceIcon(piece),
        sizes: ["m", "s", "l"],
        body: () => (
          <View className="px-4 pb-4">
            <ExtensionView piece={piece} context={{}} />
          </View>
        ),
      })),
    ],
    [pieces],
  );
}
export const kindOf = (kinds: WidgetKind[], item: HomeItem) =>
  kinds.find((kind) => kind.id === item.kind);
