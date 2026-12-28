import { View } from "react-native";
import { authorColor } from "@zerolux/chat";
import type { MemberTone } from "@zerolux/chat";
import { authorGround } from "@/components/author";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type Kind = "human" | "agent";

const light: Record<MemberTone, string> = {
  on: "bg-success",
  working: "bg-agent",
  asks: "bg-attention",
  failed: "bg-destructive",
  idle: "bg-agent/60",
  off: "border border-faint",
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
  xs: { box: "size-5", text: "text-[10.5px]", square: "rounded-[6px]" },
  sm: { box: "size-7", text: "text-[12.5px]", square: "rounded-[8.5px]" },
  md: { box: "size-9", text: "text-[15px]", square: "rounded-[11px]" },
  lg: { box: "size-15", text: "text-[24px]", square: "rounded-[18px]" },
};

/**
 * A person is round, an agent is square: the shape says who acted, not only the name. With a
 * tone, the member's light sits in the corner.
 */
export function ActorMark({
  kind,
  name,
  tone,
  size = "md",
}: {
  kind: Kind;
  name: string;
  tone?: MemberTone;
  size?: keyof typeof sizes;
}) {
  const { box, text, square } = sizes[size];
  const color = authorColor(name);
  return (
    <View className={cn("items-center justify-center", box)}>
      <View
        className={cn(
          "absolute inset-0 opacity-14",
          kind === "human" ? "rounded-full" : square,
          authorGround(name),
        )}
      />
      <Text className={cn("font-semibold", text, color)}>
        {name.slice(0, 1).toUpperCase()}
      </Text>
      {tone && tone !== "off" ? (
        <View className="absolute -right-0.5 -bottom-0.5 rounded-full bg-background p-[2px]">
          <Lamp kind="human" tone={tone} className="size-2.5" />
        </View>
      ) : null}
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
