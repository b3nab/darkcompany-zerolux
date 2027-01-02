import { useRouter } from "expo-router";
import { TalkAway } from "@/components/talk";
import { ChevronLeftIcon, XIcon } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { createContext } from "react";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { DropArea } from "@/components/drop";
import { SafeArea } from "@/components/ui/native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { mirror } from "@/src/direction";

/** The title the screen's bar shows, so what is in it does not say it again. */
export const ScreenTitle = createContext<string | undefined>(undefined);

/**
 * A screen's frame: the safe area on top, then one bar with its title and an action. A
 * screen opened over the tabs (`back`) goes back first, or closes a sheet (`back="close"`).
 */
export function Screen({
  title,
  subtitle,
  back,
  leading,
  action,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  back?: boolean | "close";
  /** Before the title, such as a chat's mark. */
  leading?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const ink = String(useCSSVariable("--color-foreground"));
  const goBack = (
    <Pressable
      onPress={() => router.back()}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel={back === "close" ? "Close" : "Back"}
      className="size-10 items-center justify-center rounded-full active:bg-accent"
    >
      {back === "close" ? (
        <XIcon color={ink} size={22} strokeWidth={1.8} />
      ) : (
        <ChevronLeftIcon
          style={mirror}
          color={ink}
          size={25}
          strokeWidth={1.8}
        />
      )}
    </Pressable>
  );
  return (
    <SafeArea className="flex-1 bg-background" edges={["top"]}>
      <DropArea>
        <View
          className={cn(
            "min-h-13 flex-row items-center gap-2 py-1.5 pr-3",
            back || leading ? "pl-2.5" : "pl-5",
          )}
        >
          {back ? goBack : null}
          {leading}
          <View className="min-w-0 flex-1">
            <Text
              accessibilityRole="header"
              className={cn(
                "font-semibold",
                back ? "text-[16.5px]" : "text-[20px]",
              )}
              numberOfLines={1}
            >
              {title}
            </Text>
            {subtitle ? (
              <Text
                className="text-[13px] text-muted-foreground"
                numberOfLines={1}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
          {action}
        </View>
        <TalkAway />
        <ScreenTitle.Provider value={title}>{children}</ScreenTitle.Provider>
      </DropArea>
    </SafeArea>
  );
}

/** An action of a screen's bar. */
export function BarButton({
  icon: Icon,
  label,
  onPress,
  selected,
  badge,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  selected?: boolean;
  badge?: number;
}) {
  const ink = String(useCSSVariable("--color-foreground"));
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      accessibilityValue={badge ? { text: String(badge) } : undefined}
      hitSlop={4}
      className={cn(
        "min-h-10 min-w-10 flex-row items-center justify-center rounded-full active:bg-accent",
        selected && "bg-accent",
      )}
    >
      <Icon color={ink} size={21} strokeWidth={1.7} />
      {badge ? (
        <Text className="self-start text-[11px] font-semibold text-attention">
          {badge}
        </Text>
      ) : null}
    </Pressable>
  );
}
