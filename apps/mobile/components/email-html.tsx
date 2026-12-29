import { ImageOffIcon } from "lucide-react-native";
import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { useOpen } from "@zerolux/ui";
import type { HtmlProps } from "@zerolux/ui";
import type { EmailLook } from "@zerolux/ui/host";
import EmailFrame from "@/components/email-frame";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useTheme } from "../src/theme";

/**
 * An email's HTML on the phone, by the kit's own rules: nothing in it runs, nothing loads
 * from the web unless allowed, links open through the app, and it is as tall as it is. A
 * message that paints itself shows on its light page; a plain one in the theme's colors.
 */
export function Html({ html, allowRemote, onAllowRemote, onLink }: HtmlProps) {
  const { resolved } = useTheme();
  const open = useOpen();
  const [text, muted, link, line, faint] = useCSSVariable([
    "--color-foreground",
    "--color-muted-foreground",
    "--color-agent-foreground",
    "--color-border",
    "--color-faint",
  ]).map(String);
  const look = useMemo<EmailLook>(
    () => ({
      scheme: resolved,
      text: text!,
      muted: muted!,
      link: link!,
      line: line!,
      // The app's fonts live in the app, not in the page: the system's own.
      font: "-apple-system, system-ui, Roboto, sans-serif",
    }),
    [resolved, text, muted, link, line],
  );
  const [shown, setShown] = useState({ height: 0, remote: 0, designed: false });
  // Whoever presses a link: the view, else the device's browser.
  const pressed = useRef(onLink);
  pressed.current = onLink;
  const onLinkPressed = useCallback(
    async (url: string) => {
      if (pressed.current) pressed.current(url);
      else await open(url).catch(() => {});
    },
    [open],
  );
  const onShown = useCallback(async (next: typeof shown) => {
    setShown((was) =>
      was.height === next.height &&
      was.remote === next.remote &&
      was.designed === next.designed
        ? was
        : next,
    );
  }, []);
  const held = !allowRemote && shown.remote > 0 && onAllowRemote;
  return (
    <View className="gap-2">
      {held ? (
        <View className="flex-row items-center gap-2 rounded-md bg-accent/60 py-1 pr-1 pl-2.5">
          <ImageOffIcon color={faint} size={14} strokeWidth={1.75} />
          <Text className="flex-1 text-[13px] text-muted-foreground">
            Remote images hidden
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onAllowRemote}
            hitSlop={6}
            className="max-w-[50%] rounded-md px-2.5 py-1.5 active:bg-accent"
          >
            <Text className="text-[13px] font-medium">Load images</Text>
          </Pressable>
        </View>
      ) : null}
      <View
        className={cn(
          "overflow-hidden",
          // A designed message on the light page it was made for, framed in the theme.
          shown.designed && "rounded-lg border border-border",
        )}
      >
        <EmailFrame
          html={html}
          allowRemote={!!allowRemote}
          look={look}
          onLink={onLinkPressed}
          onShown={onShown}
          dom={{
            scrollEnabled: false,
            bounces: false,
            overScrollMode: "never",
            style: { height: Math.max(1, shown.height) },
          }}
        />
      </View>
    </View>
  );
}
