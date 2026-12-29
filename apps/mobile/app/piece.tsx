import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { ActivityIndicator, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { uiPieces, useExtensions } from "@zerolux/chat";
import type { UiContext, UiSpace } from "@zerolux/chat";
import { ExtensionView } from "@/components/extension-view";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";
import { ViewScroll } from "@/components/view-scroll";
import { useSession } from "../src/kernel";
import { pageParams } from "../src/page";

/**
 * An extension's page, or its panel for a session, on a screen of its own. What a page is
 * opened with comes in one route param, `params`, apart from the route's own names.
 */
export default function PiecePage() {
  const {
    extension,
    name,
    space,
    session,
    params: words,
  } = useLocalSearchParams<{
    extension: string;
    name: string;
    space: UiSpace;
    session?: string;
    params?: string;
  }>();
  const params = useMemo(() => pageParams(words), [words]);
  const { url, chat } = useSession();
  const { extensions, error } = useExtensions(url);
  const muted = String(useCSSVariable("--color-muted-foreground"));
  const piece = extensions
    ? uiPieces(extensions, space).find(
        (p) => p.extension === extension && p.name === name,
      )
    : undefined;
  const actor =
    chat.sessions.find((s) => s.id === session)?.actor_id ?? undefined;
  const context = useMemo<UiContext>(
    () => (session ? { session_id: session, actor_id: actor } : {}),
    [session, actor],
  );
  return (
    <Screen back title={piece?.title ?? "Extension"}>
      {piece ? (
        piece.view.kind === "web" ? (
          <View className="flex-1 px-3 pt-2 pb-6">
            <ExtensionView piece={piece} context={context} fill />
          </View>
        ) : (
          <ViewScroll className="gap-4 px-5 pt-2 pb-10">
            <ExtensionView piece={piece} context={context} params={params} />
          </ViewScroll>
        )
      ) : extensions || error ? (
        <Text className="px-5 pt-2 text-[15px] text-faint">
          {error || "This extension is not enabled."}
        </Text>
      ) : (
        <ActivityIndicator size="small" color={muted} className="mt-6" />
      )}
    </Screen>
  );
}
