import { View } from "react-native";
import { colorOf, initialsOf } from "@zerolux/ui/host";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** The authors' six colors: a dot, a tint with its ink, and a ring. */
export const palette = [
  {
    dot: "bg-author-0",
    tint: "bg-author-0/15",
    ink: "text-author-0",
    ring: "border-author-0/30",
  },
  {
    dot: "bg-author-1",
    tint: "bg-author-1/15",
    ink: "text-author-1",
    ring: "border-author-1/30",
  },
  {
    dot: "bg-author-2",
    tint: "bg-author-2/15",
    ink: "text-author-2",
    ring: "border-author-2/30",
  },
  {
    dot: "bg-author-3",
    tint: "bg-author-3/15",
    ink: "text-author-3",
    ring: "border-author-3/30",
  },
  {
    dot: "bg-author-4",
    tint: "bg-author-4/15",
    ink: "text-author-4",
    ring: "border-author-4/30",
  },
  {
    dot: "bg-author-5",
    tint: "bg-author-5/15",
    ink: "text-author-5",
    ring: "border-author-5/30",
  },
] as const;

const sizes = {
  xs: { box: "size-[22px]", text: "text-[9px]" },
  sm: { box: "size-6", text: "text-[12px]" },
  md: { box: "size-8", text: "text-[13.5px]" },
};

/** Someone outside the workspace: their initials on the color their address keeps. */
export function PersonMark({
  name,
  email,
  size = "md",
}: {
  name: string;
  email?: string;
  size?: keyof typeof sizes;
}) {
  const color = palette[colorOf(email || name)]!;
  return (
    <View
      accessibilityLabel={email ? `${name} <${email}>` : name}
      className={cn(
        "items-center justify-center rounded-full border",
        sizes[size].box,
        color.tint,
        color.ring,
      )}
    >
      <Text
        adjustsFontSizeToFit
        numberOfLines={1}
        className={cn("font-semibold", sizes[size].text, color.ink)}
      >
        {initialsOf(name, email)}
      </Text>
    </View>
  );
}
