import { useScreenReader } from "@/src/screen-reader";
import { useCallback } from "react";
import { Pressable, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useRouter, useFocusEffect } from "expo-router";
import { MicIcon } from "lucide-react-native";
import { useCSSVariable } from "uniwind";
import {
  preparingText,
  useVoiceLine,
  useVoiceLineState,
  voiceLineStatus,
  voiceQueueKindLabels,
} from "@zerolux/chat";
import type { Approval, VoiceLine, VoiceLineState } from "@zerolux/chat";
import { FieldScroll } from "@/components/field-scroll";
import { useDeciding } from "@/src/deciding";
import { ApprovalCard } from "@/components/approval-card";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../src/kernel";

const lights = {
  human: "bg-human",
  agent: "bg-agent",
  destructive: "bg-destructive",
  faint: "bg-faint",
};

/**
 * The voice line, with the app in front: Talk, held to speak or tapped twice for hands-free;
 * where words go or who speaks; what waits in its queue; the request it just read.
 */
export default function VoiceSheet() {
  const line = useVoiceLine();
  const state = useVoiceLineState((now) => now);
  const router = useRouter();
  const reader = useScreenReader();
  const ink = String(useCSSVariable("--color-primary-foreground"));
  // Opened, the line is on.
  useFocusEffect(
    useCallback(() => {
      line?.setOn(true);
      return () => line?.leaveTalk();
    }, [line]),
  );
  if (!line || !state)
    return (
      <View className="bg-background p-6">
        <Text className="text-[15px] text-faint">Voice is not ready.</Text>
      </View>
    );
  const status = voiceLineStatus(state);
  const { queue, reading, request, heard, error } = state;
  const speaker = reading && line.label(reading.session);
  const target = state.sending
    ? state.sending.to
    : status.live || !heard
      ? state.target
      : heard.to;
  return (
    <FieldScroll
      className="bg-background"
      contentContainerClassName="gap-4 px-5 pt-6 pb-8"
    >
      <View className="flex-row items-center gap-2">
        <View
          className={cn(
            "size-2 rounded-full",
            lights[status.tone],
            status.live && "opacity-80",
          )}
        />
        <Text className="text-[14.5px] font-semibold">{status.label}</Text>
        <View className="flex-1" />
        {(speaker ?? (target && line.label(target))) ? (
          <View className="max-w-[60%] flex-row items-center gap-1.5 rounded-full bg-accent px-2.5 py-1">
            <View
              className={cn(
                "size-1.5 rounded-full",
                speaker ? "bg-agent" : "bg-human",
              )}
            />
            <Text numberOfLines={1} className="text-[13.5px] font-medium">
              {speaker ?? line.label(target!)}
            </Text>
          </View>
        ) : null}
      </View>
      <Text
        className={cn(
          "min-h-11 text-[15.5px] leading-snug",
          !state.sending &&
            reading?.preparing &&
            "text-muted-foreground tabular-nums",
        )}
      >
        {state.sending
          ? state.sending.text
          : reading?.preparing
            ? preparingText(reading.preparing)
            : reading
              ? queue.current?.key === reading.key
                ? queue.current.about
                : reading.text
              : heard && !status.live
                ? heard.text
                : ""}
      </Text>
      {queue.current || queue.waiting.length > 0 ? (
        <View accessibilityLabel="Queue" className="gap-1">
          {[...(queue.current ? [queue.current] : []), ...queue.waiting]
            .slice(0, 4)
            .map((item) => {
              const session = line.session(item.record);
              return (
                <View
                  key={`${item.session}:${item.key}`}
                  className={cn(
                    "flex-row items-center gap-2 rounded-xl px-2 py-1.5",
                    item === queue.current && "bg-accent",
                  )}
                >
                  <View
                    className={cn(
                      "size-1.5 rounded-full",
                      item.kind === "request"
                        ? "bg-human"
                        : item.kind === "error"
                          ? "bg-destructive"
                          : "bg-agent",
                    )}
                  />
                  <View className="min-w-0 flex-1">
                    <Text
                      numberOfLines={1}
                      className="text-[13.5px] font-medium"
                    >
                      {session?.agent
                        ? `${session.agent} · ${session.title || "Untitled session"}`
                        : session?.label}
                    </Text>
                    <Text
                      numberOfLines={1}
                      className="text-[14.5px] text-muted-foreground"
                    >
                      {item.about}
                    </Text>
                  </View>
                  <Text className="text-[13px] text-faint">
                    {voiceQueueKindLabels[item.kind]}
                  </Text>
                </View>
              );
            })}
        </View>
      ) : null}
      {state.kept ? <Kept line={line} kept={state.kept} /> : null}
      {request ? (
        <Asked
          key={request.id}
          request={request}
          onScreen={state.requestOnScreen}
        />
      ) : null}
      {error ? (
        <View className="flex-row items-center gap-2">
          <Text
            accessibilityRole="alert"
            className="flex-1 text-[13.5px] text-destructive"
          >
            {error.message}
          </Text>
          <Button variant="ghost" size="sm" onPress={line.dismiss}>
            <Text>Dismiss</Text>
          </Button>
        </View>
      ) : null}
      <View className="flex-row flex-wrap items-center justify-around gap-y-2">
        <Button
          variant="ghost"
          size="sm"
          accessibilityState={{ selected: state.handsFree }}
          onPress={() => line.setHandsFree(!state.handsFree)}
        >
          <Text className={cn(state.handsFree && "text-human-foreground")}>
            {state.handsFree ? "Hold to talk" : "Hands-free"}
          </Text>
        </Button>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hold to talk"
          accessibilityState={{ selected: !!status.live }}
          onPressIn={line.press}
          onPressOut={line.release}
          className={cn(
            "size-19 items-center justify-center rounded-full bg-primary active:opacity-90",
            status.live && "border-8 border-border",
          )}
        >
          <MicIcon color={ink} size={28} strokeWidth={1.75} />
        </Pressable>
        <Button
          variant="ghost"
          size="sm"
          disabled={!queue.current && !request}
          onPress={line.skip}
        >
          <Text>Skip</Text>
        </Button>
      </View>
      <View className="flex-row flex-wrap justify-center gap-2">
        {reader && !state.handsFree ? (
          <Button
            size="sm"
            variant="outline"
            disabled={!status.live && state.phase !== "idle"}
            onPress={line.tapTalk}
          >
            <Text>{status.live ? "Finish talking" : "Tap to talk"}</Text>
          </Button>
        ) : null}
        {state.quiet ? (
          <Button variant="outline" size="sm" onPress={line.resume}>
            <Text>Resume</Text>
          </Button>
        ) : state.sending ? (
          // Words heard, not gone yet: kept in their session's box instead, or an answer
          // to a request dropped.
          <Button variant="outline" size="sm" onPress={() => line.silence()}>
            <Text>{state.sending.answer ? "Do not send" : "Keep"}</Text>
          </Button>
        ) : reading || queue.current ? (
          <Button variant="outline" size="sm" onPress={() => line.silence()}>
            <Text>Quiet</Text>
          </Button>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          onPress={() => {
            line.setOn(false);
            router.back();
          }}
        >
          <Text>Voice off</Text>
        </Button>
      </View>
    </FieldScroll>
  );
}

/**
 * Words said to no session: a tap puts them in the box of the session on the screen, if
 * there is one.
 */
function Kept({
  line,
  kept,
}: {
  line: VoiceLine;
  kept: NonNullable<VoiceLineState["kept"]>;
}) {
  return (
    <View className="gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !kept.to }}
        disabled={!kept.to}
        onPress={line.placeKept}
        className="flex-row items-center gap-2 rounded-xl px-2 py-1.5 active:bg-accent"
      >
        <View className="size-1.5 rounded-full bg-human" />
        <View className="min-w-0 flex-1">
          {kept.to ? (
            <Text numberOfLines={1} className="text-[13.5px] font-medium">
              {kept.to.label}
            </Text>
          ) : null}
          <Text numberOfLines={3} className="text-[14.5px]">
            {kept.text}
          </Text>
        </View>
        <Text className="text-[13px] text-faint">Kept</Text>
      </Pressable>
      <View className="flex-row justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          onPress={() => void Clipboard.setStringAsync(kept.text)}
        >
          <Text>Copy</Text>
        </Button>
        <Button variant="ghost" size="sm" onPress={line.discardKept}>
          <Text>Discard</Text>
        </Button>
      </View>
    </View>
  );
}

/**
 * The request the line just read, decided here as on its session's screen; what the kernel
 * says when it will not take the answer shows under it.
 */
function Asked({
  request,
  onScreen,
}: {
  request: Approval;
  /** It can be answered only here, not by voice. */
  onScreen: boolean;
}) {
  const { chat, name } = useSession();
  const { busy, error, act } = useDeciding();
  return (
    <View className="gap-1.5">
      {onScreen ? (
        <Text className="text-[13.5px] text-muted-foreground">
          Answer on screen.
        </Text>
      ) : null}
      <ApprovalCard
        approval={request}
        agent={name(request.actor_id)}
        busy={busy}
        decide={(decision, options) =>
          void act(() => chat.decide(request.id, decision, options))
        }
        answer={(answer) => void act(() => chat.answer(request.id, answer))}
      />
      {error ? (
        <Text
          accessibilityRole="alert"
          className="text-[13.5px] text-destructive"
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}
