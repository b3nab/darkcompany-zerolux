import { useRouter } from "expo-router";
import { ChevronLeftIcon, XIcon } from "lucide-react-native";
import { createContext } from "react";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { SafeArea } from "@/components/ui/native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** The title the screen's bar shows, so what is in it does not say it again. */
export const ScreenTitle = createContext<string | undefined>(undefined);

/**
 * A screen's frame: the safe area on top, then one bar with its title and an action. A tab's
 * bar starts with the workspace's mark (`leading`); a screen opened over the tabs (`back`)
 * goes back first, or closes a sheet (`back="close"`).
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
  /** Before the title, such as the workspace's or a chat's mark. */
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
      className="size-9 items-center justify-center rounded-sm active:bg-accent"
    >
      {back === "close" ? (
        <XIcon color={ink} size={22} strokeWidth={1.5} />
      ) : (
        <ChevronLeftIcon color={ink} size={24} strokeWidth={1.5} />
      )}
    </Pressable>
  );
  return (
    <SafeArea className="flex-1 bg-background" edges={["top"]}>
      <View
        className={cn(
          "min-h-13 flex-row items-center gap-2.5 py-2 pr-2",
          back && "border-b border-border",
          back || leading ? "pl-2" : "pl-5",
        )}
      >
        {back ? goBack : null}
        {leading}
        <View className="min-w-0 flex-1">
          <Text className="text-[17px] font-semibold" numberOfLines={1}>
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
      <ScreenTitle.Provider value={title}>{children}</ScreenTitle.Provider>
    </SafeArea>
  );
}
