import { useBack } from "@/src/back";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import {
  useFocusEffect,
  useLocalSearchParams,
  useNavigation,
  useRouter,
} from "expo-router";
import { VideoView } from "@livekit/react-native";
import {
  CaptionsIcon,
  EllipsisIcon,
  HandIcon,
  MessagesSquareIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  VideoIcon,
  VideoOffIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useCSSVariable } from "uniwind";
import {
  activeActors,
  ago,
  endedMeetingChats,
  errorMessage,
  liveSessions,
  mayEnd,
  useMeetings,
  useRoom,
} from "@zerolux/chat";
import type {
  Actor,
  Conversation,
  Meeting,
  Meetings as MeetingList,
  Seat,
  Subtitle,
} from "@zerolux/chat";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { useActionSheet } from "@/components/action-menu";
import { ActorMark } from "@/components/member";
import { Eyebrow } from "@/components/meter";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

/**
 * Meetings on LiveKit: start one or join a live one, then the room itself, its conversation a
 * tap away. A meeting that ends leaves its conversation open.
 */
export default function Meetings() {
  const { workspace, chat, capabilities, url } = useSession();
  const { me, owner } = useMe();
  const router = useRouter();
  const params = useLocalSearchParams<{ room?: string; chat?: string }>();
  const ready = capabilities.includes("meetings-v1");
  const meetings = useMeetings(ready, url);
  const roomId = (ready && params.room) || undefined;
  const actor = (id: string) => workspace?.actors.find((a) => a.id === id);
  const enter = (id: string) => router.setParams({ room: id });
  if (!roomId)
    return (
      <Lobby
        // A chat's Meet opens the lobby for that chat: its meeting belongs to it.
        from={chat.conversations.find((c) => c.id === params.chat)}
        conversations={chat.conversations}
        ready={ready}
        meetings={meetings}
        actor={actor}
        enter={enter}
      />
    );
  return (
    <Room
      meetingId={roomId}
      meetings={meetings}
      people={activeActors(workspace?.actors ?? []).filter(
        (a) => a.kind === "human" && a.id !== me?.id,
      )}
      agents={activeActors(workspace?.actors ?? []).filter(
        (a) => a.kind === "agent" && liveSessions(chat.sessions, a.id).length,
      )}
      actor={actor}
      ends={(meeting) => mayEnd(meeting, me?.id, owner)}
      // Over the room, which stays connected below it: back is the way into the room again.
      talk={(chatId) =>
        router.push({
          pathname: "/chat/[id]",
          params: { id: chatId, room: roomId },
        })
      }
      leave={() => router.replace("/meetings")}
      // Ended, the room closes and its conversation stays open; one never seen live, the lobby.
      ended={(chatId) =>
        chatId
          ? router.replace({ pathname: "/chat/[id]", params: { id: chatId } })
          : router.replace("/meetings")
      }
    />
  );
}

function Lobby({
  from,
  conversations,
  ready,
  meetings,
  actor,
  enter,
}: {
  from?: { id: string; title: string };
  conversations: Conversation[];
  ready: boolean;
  meetings: MeetingList;
  actor: (id: string) => Actor | undefined;
  enter: (id: string) => void;
}) {
  const { me } = useMe();
  const router = useRouter();
  const faint = String(useCSSVariable("--color-faint"));
  const [title, setTitle] = useState(from?.title ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Once the live ones are listed: before that, the chat of one would read as ended.
  const past =
    ready && !meetings.loaded
      ? []
      : endedMeetingChats(conversations, meetings.meetings);
  async function start() {
    setBusy(true);
    try {
      const meeting = await meetings.start(
        title.trim() || from?.title || `${me?.name ?? "Your"}'s meeting`,
        from?.id ?? null,
      );
      enter(meeting.id);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <Screen back title="Meetings" subtitle={from && `For ${from.title}`}>
      <KeyboardAwareLegendList
        style={{ flex: 1 }}
        data={meetings.meetings}
        estimatedItemSize={80}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20 }}
        ListHeaderComponent={
          <View className="gap-6 pb-2.5">
            <View className="gap-2">
              <TextInput
                value={title}
                onChangeText={setTitle}
                editable={ready}
                accessibilityState={{ disabled: !ready }}
                placeholder="Weekly sync"
                accessibilityLabel="Meeting title"
                className="min-h-11 rounded-xl border border-input bg-background px-3.5 font-sans text-[16px] text-foreground placeholder:text-muted-foreground"
              />
              <Button disabled={!ready || busy} onPress={() => void start()}>
                <Text>Start a meeting</Text>
              </Button>
            </View>
            {error || meetings.error ? (
              <Text className="text-[15px] text-destructive">
                {error || meetings.error}
              </Text>
            ) : null}
            <Eyebrow>Live now · {meetings.meetings.length}</Eyebrow>
          </View>
        }
        renderItem={({ item: meeting }) => (
          <View
            key={meeting.id}
            className="mb-2.5 flex-row items-center gap-3 rounded-[22px] border border-border bg-card p-4"
          >
            <View className="flex-1 gap-0.5">
              <Text className="text-[15px] font-semibold" numberOfLines={1}>
                {meeting.title}
              </Text>
              <Text
                className="text-[13.5px] text-muted-foreground"
                numberOfLines={1}
              >
                {meeting.participants
                  .map((id) => actor(id)?.name ?? "someone")
                  .join(", ")}{" "}
                · started {ago(meeting.started_at)}
              </Text>
            </View>
            <Button size="sm" onPress={() => enter(meeting.id)}>
              <Text>Join</Text>
            </Button>
          </View>
        )}
        ListEmptyComponent={
          <Text className="text-[15px] text-muted-foreground">
            {ready
              ? "No meeting right now."
              : "This kernel has no meeting rooms yet."}
          </Text>
        }
        ListFooterComponent={
          past.length ? (
            <View
              className={cn(
                "gap-2.5",
                meetings.meetings.length ? "pt-3.5" : "pt-6",
              )}
            >
              <Eyebrow>Past meetings</Eyebrow>
              {past.map((c) => (
                <Pressable
                  key={c.id}
                  accessibilityRole="link"
                  onPress={() =>
                    router.push({
                      pathname: "/chat/[id]",
                      params: { id: c.id },
                    })
                  }
                  className="flex-row items-center gap-3 rounded-[22px] border border-border bg-card p-4 active:opacity-60"
                >
                  <MessagesSquareIcon
                    color={faint}
                    size={17}
                    strokeWidth={1.8}
                  />
                  <Text
                    numberOfLines={1}
                    className="min-w-0 flex-1 text-[15px] font-medium"
                  >
                    {c.title}
                  </Text>
                  {c.last_message ? (
                    <Text className="text-[13.5px] text-muted-foreground">
                      {ago(c.last_message.created_at)}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
            </View>
          ) : null
        }
      />
    </Screen>
  );
}

function Room({
  meetingId,
  meetings,
  people,
  agents,
  actor,
  ends,
  talk,
  leave,
  ended,
}: {
  meetingId: string;
  meetings: MeetingList;
  /** Who can be brought in. */
  people: Actor[];
  agents: Actor[];
  actor: (id: string) => Actor | undefined;
  /** The person ends this meeting for everyone. */
  ends: (meeting: Meeting) => boolean;
  /** Opens the meeting's own conversation. */
  talk: (chatId: string) => void;
  leave: () => void;
  /** The meeting is over: its conversation, if it was ever seen, is what stays. */
  ended: (chatId?: string) => void;
}) {
  const meeting = meetings.meetings.find((m) => m.id === meetingId);
  // The meeting as last listed: once it ends it is no longer listed, and its conversation stays.
  const seen = useRef(meeting);
  if (meeting) seen.current = meeting;
  // With its conversation open over it, the room closes when it shows again.
  const navigation = useNavigation();
  const over = () => {
    if (navigation.isFocused()) ended(seen.current?.chat_id);
  };
  const room = useRoom(meetingId, meetings.join, over);
  // Listed, and missing now: it ended.
  const gone = meetings.loaded && !meeting;
  useFocusEffect(
    useCallback(() => {
      if (gone) over();
      // `over` only navigates.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [gone]),
  );
  const [inviting, setInviting] = useState(false);
  useBack(inviting, () => setInviting(false));
  const more = useActionSheet();
  const [captions, setCaptions] = useState(true);
  const [ending, setEnding] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const inRoom = new Set(room.seats.map((s) => s.actorId));
  // Brought in and not in the room yet: shown apart from those who are.
  const invited = (meeting?.invited ?? []).filter((id) => !inRoom.has(id));
  const invitable = [...people, ...agents].filter(
    (a) => !inRoom.has(a.id) && !meeting?.invited.includes(a.id),
  );
  return (
    <Screen
      back
      title={meeting?.title ?? "Meeting"}
      subtitle={`${meeting ? `${duration(now - meeting.started_at)} · ` : ""}${room.seats.length} in the room`}
    >
      <ScrollView contentContainerClassName="gap-4 px-4 py-4">
        {room.error || ending || meetings.error ? (
          <Text className="text-[15px] text-destructive">
            {room.error || ending || meetings.error}
          </Text>
        ) : null}
        {!room.live && !room.error && (
          <Text className="text-center text-[15px] text-muted-foreground">
            Joining…
          </Text>
        )}
        <View className="flex-row flex-wrap gap-2.5">
          {room.seats.map((seat) => (
            <Tile key={seat.identity} seat={seat} actor={actor(seat.actorId)} />
          ))}
          {room.live &&
            invited.map((id) => <Invited key={id} actor={actor(id)} />)}
        </View>
        {captions ? <Subtitles lines={room.subtitles} actor={actor} /> : null}
        {/* One row, as phone calls have it: the rest behind "…". */}
        <View className="flex-row flex-wrap items-center justify-center gap-2.5">
          <Control
            icon={room.microphone ? MicIcon : MicOffIcon}
            label={room.microphone ? "Mute" : "Unmute"}
            danger={!room.microphone}
            disabled={!room.live}
            onPress={() => void room.setMicrophone(!room.microphone)}
          />
          <Control
            icon={room.camera ? VideoIcon : VideoOffIcon}
            label={room.camera ? "Turn the camera off" : "Turn the camera on"}
            active={room.camera}
            disabled={!room.live}
            onPress={() => void room.setCamera(!room.camera)}
          />
          <Control
            icon={CaptionsIcon}
            label="Subtitles"
            active={captions}
            onPress={() => setCaptions(!captions)}
          />
          <Control
            icon={MessagesSquareIcon}
            label="Chat"
            disabled={!meeting}
            onPress={() => meeting && talk(meeting.chat_id)}
          />
          <Control
            icon={EllipsisIcon}
            label="More"
            active={room.hand || inviting}
            onPress={() =>
              more.show([
                {
                  title: room.hand ? "Lower your hand" : "Raise your hand",
                  disabled: !room.live,
                  onPress: () => void room.setHand(!room.hand),
                },
                {
                  title: "Invite",
                  disabled: !room.live,
                  onPress: () => setInviting(!inviting),
                },
                ...(meeting && ends(meeting)
                  ? [
                      {
                        title: "End meeting",
                        tone: "danger" as const,
                        onPress: () =>
                          void meetings.end(meetingId).then(
                            () => setEnding(""),
                            (e: unknown) => setEnding(errorMessage(e)),
                          ),
                      },
                    ]
                  : []),
              ])
            }
          />
          <Control icon={PhoneOffIcon} label="Leave" danger onPress={leave} />
        </View>
        {more.sheet}
        {inviting && (
          <View className="gap-1 rounded-2xl bg-foreground/5 p-3.5">
            {invitable.map((agent) => (
              <Pressable
                key={agent.id}
                accessibilityRole="button"
                accessibilityLabel={`Invite ${agent.name}`}
                onPress={() => {
                  setInviting(false);
                  void meetings.invite(meetingId, agent.id);
                }}
                className="flex-row items-center gap-2.5 rounded-lg py-2 active:bg-accent"
              >
                <ActorMark kind={agent.kind} name={agent.name} size="sm" />
                <Text className="text-[15px] font-medium">{agent.name}</Text>
              </Pressable>
            ))}
            {invitable.length === 0 && (
              <Text className="py-1 text-[15px]">Everyone is here.</Text>
            )}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

/** The latest words said in the room, each with who said it. */
function Subtitles({
  lines,
  actor,
}: {
  lines: Subtitle[];
  actor: (id: string) => Actor | undefined;
}) {
  if (!lines.length) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      className="gap-1 rounded-2xl border border-border bg-card px-4 py-3"
    >
      {lines.map((line) => {
        const who = line.actorId ? actor(line.actorId) : undefined;
        return (
          <Text key={line.id} className="text-[15.5px] leading-[21px]">
            {who ? (
              <Text
                className={cn(
                  "text-[14.5px]",
                  who.kind === "agent" ? "font-medium" : "font-semibold",
                )}
              >
                {who.name}
                {"  "}
              </Text>
            ) : null}
            {line.text}
          </Text>
        );
      })}
    </View>
  );
}

/** Someone brought into the meeting that is not in the room yet. */
function Invited({ actor }: { actor?: Actor }) {
  return (
    <View
      className="overflow-hidden rounded-[26px] border border-dashed border-input"
      style={{ width: "48.5%", aspectRatio: 3 / 4 }}
    >
      <View className="flex-1 items-center justify-center opacity-60">
        <ActorMark
          kind={actor?.kind === "human" ? "human" : "agent"}
          name={actor?.name ?? "?"}
          size="lg"
        />
      </View>
      <View className="absolute bottom-3 start-3 max-w-[85%] flex-row items-center gap-1.5 rounded-full bg-background/75 px-2.5 py-1">
        <Text numberOfLines={1} className="text-[13.5px] font-medium">
          {actor?.name ?? "Agent"}
          <Text className="font-sans text-[13.5px] text-faint"> · invited</Text>
        </Text>
      </View>
    </View>
  );
}

/** One person or agent: their camera or screen, else their mark, lit while speaking. */
function Tile({ seat, actor }: { seat: Seat; actor?: Actor }) {
  const human = actor?.kind === "human";
  const [muted, hand] = useCSSVariable([
    "--color-destructive",
    "--color-primary-foreground",
  ]);
  const video = seat.screen ?? seat.camera;
  return (
    <View
      className={cn(
        "overflow-hidden rounded-[26px] border-2 bg-foreground/5",
        seat.speaking ? "border-agent" : "border-transparent",
      )}
      style={{ width: "48.5%", aspectRatio: 3 / 4 }}
    >
      {video ? (
        <VideoView
          videoTrack={video}
          objectFit="cover"
          // People see themselves as in a mirror; a shared screen reads as it is.
          mirror={seat.local && !seat.screen}
          style={{ flex: 1 }}
        />
      ) : (
        <View className="flex-1 items-center justify-center">
          <ActorMark
            kind={human ? "human" : "agent"}
            name={actor?.name ?? "?"}
            size="lg"
          />
        </View>
      )}
      {seat.hand && (
        <View className="absolute top-2 end-2 size-7 items-center justify-center rounded-full bg-human">
          <HandIcon color={String(hand)} size={14} />
        </View>
      )}
      <View className="absolute bottom-3 start-3 max-w-[85%] flex-row items-center gap-1.5 rounded-full bg-background/75 px-2.5 py-1">
        {!seat.microphone && <MicOffIcon color={String(muted)} size={12} />}
        <Text
          numberOfLines={1}
          className={cn("text-[13.5px] font-medium", !human && "font-medium")}
        >
          {actor?.name ?? "Guest"}
          {seat.local ? " · you" : ""}
        </Text>
      </View>
    </View>
  );
}

function Control({
  icon: Icon,
  label,
  active,
  danger,
  disabled,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const [ink, alarm] = useCSSVariable([
    "--color-foreground",
    "--color-destructive-foreground",
  ]);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      className={cn(
        "size-13 items-center justify-center rounded-full",
        danger
          ? "bg-destructive"
          : active
            ? "bg-foreground/18"
            : "bg-foreground/7",
        disabled && "opacity-50",
      )}
    >
      <Icon color={String(danger ? alarm : ink)} size={21} strokeWidth={1.7} />
    </Pressable>
  );
}

const duration = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(s / 3600);
  return `${hours ? `${hours}:` : ""}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
};
