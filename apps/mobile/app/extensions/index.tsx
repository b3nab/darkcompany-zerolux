import { useScreenReader } from "@/src/screen-reader";
import { useRouter } from "expo-router";
import {
  ChevronRightIcon,
  LibraryIcon,
  PackagePlusIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react-native";
import { useState } from "react";
import type { ReactNode } from "react";
import { Alert, Pressable, RefreshControl, View } from "react-native";
import { mirror } from "@/src/direction";
import { Switch } from "@/components/switch";
import { useCSSVariable } from "uniwind";
import {
  addMarketplace,
  disableExtension,
  enableExtension,
  errorMessage,
  extensionGroups,
  extensionsNotice,
  marketplaceIndexes,
  marketplaceName,
  removeExtension,
  useExtensions,
  useMarketplace,
} from "@zerolux/chat";
import type { Extension } from "@zerolux/chat";
import { ExtensionIcon, matches, useProposer } from "@/components/extensions";
import { FieldScroll } from "@/components/field-scroll";
import { LowSheet } from "@/components/low-sheet";
import { MarketMark, OfferRow } from "@/components/offers";
import { BarButton, Screen } from "@/components/screen";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useKernel, useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

const Head = ({ children, loud }: { children: string; loud?: boolean }) => (
  <Text
    accessibilityRole="header"
    className={cn(
      "px-4 pb-1 text-[13.5px] text-faint",
      loud && "text-attention",
    )}
  >
    {children}
  </Text>
);

/**
 * The extensions' own space: what agents propose, what the workspace has, on or off, and each
 * marketplace it can take from. Typed words are looked for in all of them.
 */
export default function Extensions() {
  const reader = useScreenReader();
  const { url } = useSession();
  const { here } = useKernel();
  const { owner } = useMe();
  const router = useRouter();
  const { extensions, error, reload } = useExtensions(url);
  const { marketplace, reload: recheck } = useMarketplace(url, owner);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [reading, setReading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [address, setAddress] = useState("");
  const [faint, ink] = useCSSVariable([
    "--color-faint",
    "--color-foreground",
  ]).map(String);
  const refresh = () => {
    if (reading) return;
    setReading(true);
    void Promise.all([reload(), recheck()]).finally(() => setReading(false));
  };
  const typed = query.trim();
  const proposed = extensions?.filter((one) => one.proposed_by) ?? [];
  const groups = extensionGroups(
    (extensions ?? []).filter((one) => !one.proposed_by).filter(matches(query)),
    marketplace?.offers ?? [],
  );
  const updates = new Map(
    groups.updates.map((one) => [one.extension.id, one.offer]),
  );
  const mine = [...groups.active, ...groups.development, ...groups.disabled];
  const act = (work: () => Promise<unknown>) => {
    setBusy(true);
    setFailure("");
    work()
      .then(extensionsNotice)
      .catch((e: unknown) => setFailure(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  const place = (
    key: string,
    mark: ReactNode,
    title: string,
    count: number | undefined,
    go: () => void,
  ) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      onPress={go}
      className="min-h-13 flex-row items-center gap-3.5 px-4 active:bg-accent"
    >
      <View className="w-7 items-center">{mark}</View>
      <Text numberOfLines={1} className="flex-1 text-[16px]">
        {title}
      </Text>
      {count === undefined ? null : (
        <Text className="text-[15px] text-faint">{count}</Text>
      )}
      <ChevronRightIcon
        style={mirror}
        color={faint}
        size={17}
        strokeWidth={1.8}
      />
    </Pressable>
  );
  const market = (from?: string) =>
    router.push({
      pathname: "/extensions/market",
      params: from ? { from } : {},
    });
  return (
    <Screen
      back
      title="Extensions"
      action={
        <View className="flex-row">
          {reader ? (
            <BarButton
              icon={RefreshCwIcon}
              label="Refresh extensions"
              onPress={refresh}
            />
          ) : null}
          {owner ? (
            <BarButton
              icon={PlusIcon}
              label="New extension"
              onPress={() => router.push("/extensions/new")}
            />
          ) : null}
        </View>
      }
    >
      <FieldScroll
        contentContainerClassName="gap-6 pt-1 pb-14"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl refreshing={reading} onRefresh={refresh} />
        }
      >
        <View className="px-4">
          <SearchField
            value={query}
            onChange={setQuery}
            label="Find an extension"
          />
        </View>
        {error || failure ? (
          <Text className="px-4 text-[15px] text-destructive">
            {failure || error}
          </Text>
        ) : null}
        {proposed.length && !typed ? (
          <View className="gap-2">
            <Head loud>Proposed by your agents</Head>
            {proposed.map((one) => (
              <Proposal
                key={one.id}
                extension={one}
                busy={busy}
                decline={() => act(() => removeExtension(one.id, url))}
              />
            ))}
          </View>
        ) : null}
        {groups.updates.length > 1 && owner && !typed ? (
          <View className="flex-row items-center gap-3 px-4">
            <Text className="flex-1 text-[16px]">
              {groups.updates.length} updates
            </Text>
            <Button size="sm" onPress={() => router.push("/update-all")}>
              <Text>Update all</Text>
            </Button>
          </View>
        ) : null}
        {mine.length || !typed ? (
          <View>
            <Head>In this workspace</Head>
            {mine.map((one) => {
              const offer = updates.get(one.id);
              return (
                <View
                  key={one.id}
                  className="flex-row flex-wrap items-center gap-3.5 px-4"
                >
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      router.push({
                        pathname: "/extensions/[id]",
                        params: { id: one.id },
                      })
                    }
                    className="min-h-16 min-w-40 flex-1 flex-row items-center gap-3.5 active:bg-accent"
                  >
                    <ExtensionIcon
                      id={one.id}
                      name={one.name}
                      card={one.card}
                      extension={one}
                    />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text
                        numberOfLines={1}
                        className={cn(
                          "text-[16px] font-medium",
                          !one.enabled && "text-muted-foreground",
                        )}
                      >
                        {one.name}
                      </Text>
                      <Text
                        numberOfLines={1}
                        className={cn(
                          "text-[14px] text-muted-foreground",
                          one.error && "text-destructive",
                        )}
                      >
                        {one.error ?? (one.dev ? "Made here" : one.description)}
                      </Text>
                    </View>
                  </Pressable>
                  {offer && owner ? (
                    <Button
                      size="sm"
                      accessibilityLabel={`Update ${one.name}`}
                      onPress={() =>
                        router.push({
                          pathname: "/consent",
                          params: { id: one.id },
                        })
                      }
                    >
                      <Text>Update</Text>
                    </Button>
                  ) : null}
                  {owner ? (
                    <Switch
                      accessibilityLabel={one.name}
                      value={one.enabled}
                      disabled={busy}
                      onValueChange={(on) =>
                        act(() =>
                          on
                            ? enableExtension(one.id, url)
                            : disableExtension(one.id, url),
                        )
                      }
                    />
                  ) : null}
                </View>
              );
            })}
            {extensions && !mine.length ? (
              <Text className="px-4 text-[15px] text-faint">None yet.</Text>
            ) : null}
          </View>
        ) : null}
        {typed ? (
          <View>
            <Head>In the marketplaces</Head>
            {(marketplace?.offers ?? [])
              .filter(matches(query))
              .filter((offer) => !mine.some((one) => one.id === offer.id))
              .map((offer) => (
                <OfferRow
                  key={offer.index + offer.id}
                  offer={offer}
                  marketplace={marketplace}
                  named
                />
              ))}
          </View>
        ) : (
          <View>
            <Head>Marketplaces</Head>
            {place(
              "all",
              <LibraryIcon color={ink} size={21} strokeWidth={1.7} />,
              "All of them",
              marketplace?.offers.length,
              () => market(),
            )}
            {marketplaceIndexes(marketplace).map((index) => {
              const name = marketplaceName(index, marketplace);
              return place(
                index,
                <MarketMark index={index} name={name} />,
                name,
                marketplace?.offers.filter((offer) => offer.index === index)
                  .length,
                () => market(index),
              );
            })}
            {owner ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setAdding(true)}
                className="min-h-13 flex-row items-center gap-3.5 px-4 active:bg-accent"
              >
                <View className="w-7 items-center">
                  <PlusIcon color={faint} size={20} strokeWidth={1.8} />
                </View>
                <Text className="flex-1 text-[16px] text-muted-foreground">
                  Add a marketplace
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
        {typed ? null : (
          <View>
            <Head>Your own</Head>
            {place(
              "yours",
              <PackagePlusIcon color={ink} size={21} strokeWidth={1.7} />,
              "Made here",
              groups.development.length,
              () => router.push("/extensions/yours"),
            )}
          </View>
        )}
      </FieldScroll>
      <LowSheet
        open={adding}
        close={() => setAdding(false)}
        title="Add a marketplace"
      >
        <View className="gap-3 px-5 pt-1">
          <Input
            accessibilityLabel="Marketplace address"
            placeholder="https://extensions.example.com/index.json"
            value={address}
            onChangeText={setAddress}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
          {failure ? (
            <Text className="text-[14.5px] text-destructive">{failure}</Text>
          ) : null}
          <Button
            accessibilityState={{ busy }}
            disabled={busy || !address.trim()}
            onPress={() => {
              setBusy(true);
              setFailure("");
              addMarketplace(here ?? url, address)
                .then(
                  (added) => {
                    setAdding(false);
                    setAddress("");
                    market(added.url);
                  },
                  (e: unknown) => setFailure(errorMessage(e)),
                )
                .finally(() => setBusy(false));
            }}
          >
            <Text>Add</Text>
          </Button>
        </View>
      </LowSheet>
    </Screen>
  );
}

/** What an agent proposed: nothing of it runs before its owner says so. */
function Proposal({
  extension,
  busy,
  decline,
}: {
  extension: Extension;
  busy: boolean;
  decline: () => void;
}) {
  const router = useRouter();
  const { owner } = useMe();
  const agent = useProposer(extension);
  return (
    <View className="mx-4 gap-3 rounded-[22px] border border-border bg-card p-4">
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          router.push({
            pathname: "/extensions/[id]",
            params: { id: extension.id },
          })
        }
        className="gap-3 active:opacity-80"
      >
        <View className="flex-row items-center gap-3.5">
          <ExtensionIcon
            id={extension.id}
            name={extension.name}
            card={extension.card}
            extension={extension}
          />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text numberOfLines={1} className="text-[16px] font-medium">
              {extension.name}
            </Text>
            <Text className="text-[14px] text-faint">Proposed by {agent}</Text>
          </View>
        </View>
        <Text className="text-[15px] leading-[21px] text-muted-foreground">
          {extension.description}
        </Text>
      </Pressable>
      {owner ? (
        <View className="flex-row flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy}
            onPress={() =>
              router.push({
                pathname: "/consent",
                params: { id: extension.id },
              })
            }
          >
            <Text>Review and enable</Text>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onPress={() =>
              Alert.alert(`Remove ${extension.name}?`, undefined, [
                { text: "Cancel", style: "cancel" },
                { text: "Remove", style: "destructive", onPress: decline },
              ])
            }
          >
            <Text>Remove</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );
}
