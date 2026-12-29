import { useRouter } from "expo-router";
import {
  CheckIcon,
  PackagePlusIcon,
  PlusIcon,
  RotateCwIcon,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  errorMessage,
  extensionsNotice,
  loadExtensionFolder,
  marketplaceName,
  request,
  useExtensions,
  useMarketplace,
  useMarketplaces,
  extensionShares,
  shareExtension,
} from "@zerolux/chat";
import type { Extension, SharePlace } from "@zerolux/chat";
import { ExtensionIcon } from "@/components/extensions";
import { LowSheet } from "@/components/low-sheet";
import { MarketMark } from "@/components/offers";
import { BarButton, Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useKernel, useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

/** What is made here: each with its folder, read again as it changes, and given to others. */
export default function Yours() {
  const { url } = useSession();
  const { here } = useKernel();
  const { owner } = useMe();
  const router = useRouter();
  const { extensions } = useExtensions(url);
  const { marketplace } = useMarketplace(url, owner);
  const { marketplaces } = useMarketplaces(here, Boolean(here));
  const [sharing, setSharing] = useState<Extension>();
  const [to, setTo] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState<string>();
  const [error, setError] = useState("");
  const [muted, ink] = useCSSVariable([
    "--color-muted-foreground",
    "--color-foreground",
  ]).map(String);
  const mine = (extensions ?? []).filter((one) => one.dev && !one.proposed_by);
  const [places, setPlaces] = useState<SharePlace[]>([]);
  useEffect(() => {
    if (sharing)
      extensionShares(url).then(setPlaces, (e: unknown) =>
        setError(errorMessage(e)),
      );
  }, [sharing, url]);
  const chosen = to ?? places[0]?.index;
  const act = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    return work()
      .then(extensionsNotice)
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Screen
      back
      title="Made here"
      action={
        owner ? (
          <BarButton
            icon={PlusIcon}
            label="New extension"
            onPress={() => router.push("/extensions/new")}
          />
        ) : null
      }
    >
      <ScrollView contentContainerClassName="gap-3 px-4 pt-2 pb-14">
        {error ? (
          <Text className="text-[15px] text-destructive">{error}</Text>
        ) : null}
        {mine.map((one) => {
          const shared = (marketplace?.offers ?? []).filter(
            (offer) => offer.id === one.id,
          );
          return (
            <View
              key={one.id}
              className="gap-3 rounded-[22px] border border-border bg-card p-4"
            >
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  router.push({
                    pathname: "/extensions/[id]",
                    params: { id: one.id },
                  })
                }
                className="flex-row items-center gap-3.5 active:opacity-60"
              >
                <ExtensionIcon
                  id={one.id}
                  name={one.name}
                  card={one.card}
                  extension={one}
                />
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text numberOfLines={1} className="text-[16px] font-medium">
                    {one.name}
                    <Text className="text-[14px] text-faint">
                      {`  ${one.version}`}
                    </Text>
                  </Text>
                  <Text
                    numberOfLines={1}
                    className={cn(
                      "text-[14px] text-faint",
                      one.error && "text-destructive",
                    )}
                  >
                    {one.error ?? one.source}
                  </Text>
                </View>
              </Pressable>
              {shared.length ? (
                <Text className="text-[14px] text-muted-foreground">
                  In{" "}
                  {shared
                    .map((offer) => marketplaceName(offer.index, marketplace))
                    .join(", ")}
                </Text>
              ) : null}
              {owner ? (
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    accessibilityLabel={`Share ${one.name}`}
                    onPress={() => setSharing(one)}
                  >
                    <Text>Share</Text>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    accessibilityLabel={`Read ${one.name} again`}
                    accessibilityValue={
                      read === one.id ? { text: "Read" } : undefined
                    }
                    disabled={busy}
                    onPress={() =>
                      void act(async () => {
                        await loadExtensionFolder(one.source, url);
                        setRead(one.id);
                        setTimeout(() => setRead(undefined), 2500);
                      })
                    }
                  >
                    {read === one.id ? (
                      <CheckIcon color={ink} size={16} strokeWidth={2} />
                    ) : (
                      <RotateCwIcon color={ink} size={16} strokeWidth={1.8} />
                    )}
                    <Text>Read again</Text>
                  </Button>
                </View>
              ) : null}
            </View>
          );
        })}
        {extensions && !mine.length ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/extensions/new")}
            className="items-center gap-1.5 rounded-[22px] border border-dashed border-input px-8 py-12 active:bg-accent"
          >
            <PackagePlusIcon color={muted} size={26} strokeWidth={1.6} />
            <Text className="pt-1 text-[17px] font-medium">Make your own</Text>
            <Text className="text-center text-[15px] leading-[21px] text-muted-foreground">
              A page, a widget, a tool for your agents: say what you need
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
      <LowSheet
        open={!!sharing}
        close={() => setSharing(undefined)}
        title={`Share ${sharing?.name ?? ""} ${sharing?.version ?? ""}`}
      >
        {places.map((one) => {
          const name = one.computer
            ? "This computer"
            : marketplaceName(one.index, marketplace);
          return (
            <Pressable
              key={one.index}
              accessibilityRole="radio"
              accessibilityState={{ checked: chosen === one.index }}
              onPress={() => setTo(one.index)}
              className="min-h-15 flex-row items-center gap-3.5 px-5 active:bg-accent"
            >
              <MarketMark index={one.index} name={name} />
              <View className="flex-1">
                <Text className="text-[16px]">{name}</Text>
                <Text className="text-[14px] text-faint">
                  {one.computer
                    ? "Every workspace of this computer"
                    : "Everyone who has this marketplace"}
                </Text>
              </View>
              {chosen === one.index ? (
                <CheckIcon color={ink} size={19} strokeWidth={2.2} />
              ) : null}
            </Pressable>
          );
        })}
        <View className="px-5 pt-3">
          <Button
            disabled={busy || !chosen}
            onPress={() =>
              void act(() => shareExtension(sharing!.id, chosen!, url)).then(
                () => setSharing(undefined),
              )
            }
          >
            <Text>Share</Text>
          </Button>
        </View>
      </LowSheet>
    </Screen>
  );
}
