import { View } from "react-native";
import type { MemberTone } from "@zerolux/chat";
import { CharacterFace, useFace } from "@/components/character";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type Kind = "human" | "agent";

const light: Record<MemberTone, string> = {
  on: "bg-human",
  working: "bg-agent",
  connecting: "bg-faint",
  connected: "bg-agent/60",
  attention: "bg-attention",
  stopped: "border border-faint",
};

/** The small light beside a member: round for people, square for agents, like their marks. */
export function Lamp({
  kind,
  tone,
  className,
}: {
  kind: Kind;
  tone: MemberTone;
  className?: string;
}) {
  return (
    <View
      className={cn(
        "size-2",
        kind === "human" ? "rounded-full" : "rounded-[1.5px]",
        light[tone],
        className,
      )}
    />
  );
}

const sizes = {
  sm: { box: "size-6", text: "text-[10px]", square: "rounded-sm" },
  md: { box: "size-8", text: "text-xs", square: "rounded-md" },
  lg: { box: "size-14", text: "text-lg", square: "rounded-xl" },
};

/**
 * A person is round, an agent is square: the shape says who acted, not only the name. An agent
 * with a character shows its face in its square, else its initials. With a tone, the member's
 * light sits in the corner.
 */
export function ActorMark({
  kind,
  name,
  id,
  tone,
  size = "md",
}: {
  kind: Kind;
  name: string;
  /** Whose mark it is: an agent's character shows by it. */
  id?: string;
  tone?: MemberTone;
  size?: keyof typeof sizes;
}) {
  const { box, text, square } = sizes[size];
  const face = useFace(kind === "agent" ? id : undefined);
  return (
    <View
      className={cn(
        "items-center justify-center border",
        box,
        kind === "human"
          ? "rounded-full border-human/35 bg-human/10"
          : cn(square, "border-agent/35 bg-agent/10"),
      )}
    >
      {face ? (
        <View className={cn("size-full overflow-hidden", square)}>
          <CharacterFace preview={face} className="size-full" />
        </View>
      ) : (
        <Text
          className={cn(
            text,
            kind === "human"
              ? "font-semibold text-human-foreground"
              : "font-mono text-agent-foreground",
          )}
        >
          {kind === "human" ? name.slice(0, 1).toUpperCase() : name.slice(0, 2)}
        </Text>
      )}
      {tone && (
        <View className="absolute -right-1 -bottom-1 rounded-full bg-background p-0.5">
          <Lamp kind={kind} tone={tone} />
        </View>
      )}
    </View>
  );
}

/** A labeled fact about a member or session: the label in a fixed column, the value beside it. */
export function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <View className="flex-row items-center gap-3 py-1.5">
      <Text className="w-24 text-sm text-faint">{label}</Text>
      <View className="min-w-0 flex-1">{children}</View>
    </View>
  );
}
