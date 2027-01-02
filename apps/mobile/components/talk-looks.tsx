import {
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useCSSVariable } from "uniwind";
import { talkOpen, talkState, useTalk, useTalks } from "@zerolux/chat";
import { Presence } from "@/components/talk-orb";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** One of a talk's round controls. */
export function Round({
  icon: Icon,
  label,
  selected,
  tone,
  size = 52,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  selected?: boolean;
  tone?: "end" | "off";
  size?: number;
  onPress: () => void;
}) {
  const color = String(
    useCSSVariable(
      tone === "end"
        ? "--color-destructive-foreground"
        : tone === "off"
          ? "--color-destructive"
          : "--color-foreground",
    ),
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{ width: size, height: size }}
      className={cn(
        "items-center justify-center rounded-full active:opacity-70",
        tone === "end"
          ? "bg-destructive"
          : tone === "off"
            ? "bg-destructive/12"
            : selected
              ? "bg-foreground/16"
              : "bg-foreground/7",
      )}
    >
      <Icon color={color} size={size * 0.42} strokeWidth={1.7} />
    </Pressable>
  );
}

/** A sentence whose words take their ink as they are said. */
export function Said({
  words,
  progress,
  className,
}: {
  words: string;
  progress: () => number;
  className?: string;
}) {
  const still = useReducedMotion();
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (still) return setAt(words.length);
    setAt(0);
    const timer = setInterval(() => setAt(progress() * words.length), 80);
    return () => clearInterval(timer);
  }, [words, progress, still]);
  let from = 0;
  return (
    <Text className={className}>
      {words.split(/(?<=\s)/).map((word, i) => {
        const said = from <= at;
        from += word.length;
        return (
          <Text
            key={i}
            className={cn(className, !said && "text-foreground/32")}
          >
            {word}
          </Text>
        );
      })}
    </Text>
  );
}

/** As a presence, over the box: the words large, and what one does with them under. */
export function PresenceDock({ working }: { working: boolean }) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  const words =
    talk.turn === "speaking" || talk.turn === "sending"
      ? talk.words
      : undefined;
  return (
    <View
      nativeID="talk-dock"
      accessibilityLabel="Talk"
      className="items-center gap-4 px-5 pt-3 pb-2"
    >
      <View className="min-h-16 justify-end">
        {words && talk.turn === "speaking" ? (
          <Said
            words={words}
            progress={talks.progress}
            className="text-center text-[22px] leading-[30px]"
          />
        ) : (
          <Text
            className={cn(
              "text-center",
              words ? "text-[20px] leading-[28px]" : "text-[15.5px]",
              talk.error
                ? "text-destructive"
                : talk.asks && talkOpen(talk)
                  ? "text-attention"
                  : "text-muted-foreground",
            )}
          >
            {words ?? (talk.turn === "hearing" ? "" : talkState(talk))}
          </Text>
        )}
      </View>
      <View className="flex-row items-center justify-center gap-3.5">
        <Round
          icon={talk.muted ? MicOffIcon : MicIcon}
          label={talk.muted ? "Unmute" : "Mute"}
          selected={talk.muted}
          tone={talk.muted ? "off" : undefined}
          onPress={() => talks.mute(!talk.muted)}
        />
        <Presence
          talk={talk}
          talks={talks}
          size={92}
          working={working}
          onPress={talk.turn === "speaking" ? talks.skip : undefined}
        />
        <Round
          icon={talk.silent ? VolumeXIcon : Volume2Icon}
          label={talk.silent ? "Read answers aloud" : "Only write answers"}
          selected={talk.silent}
          onPress={() => talks.silence(!talk.silent)}
        />
        <Round
          icon={PhoneOffIcon}
          label="End the talk"
          tone="end"
          onPress={talks.end}
        />
      </View>
    </View>
  );
}
