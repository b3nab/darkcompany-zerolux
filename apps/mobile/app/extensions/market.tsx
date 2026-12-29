import { useScreenReader } from "@/src/screen-reader";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import {
  extensionCategories,
  marketplaceName,
  offerAction,
  removeMarketplace,
  useMarketplace,
  useMarketplaces,
} from "@zerolux/chat";
import { Menu } from "@/components/action-menu";
import { matches } from "@/components/extensions";
import { LegendList } from "@legendapp/list/react-native";
import { OfferRow } from "@/components/offers";
import { RefreshCwIcon } from "lucide-react-native";
import { BarButton, Screen } from "@/components/screen";
import { SearchField } from "@/components/search-field";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useKernel, useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

const order = { update: 0, install: 1, installed: 2 };

/** What one marketplace offers, or all of them, searched and by what it is for. */
export default function Market() {
  const { url } = useSession();
  const { here } = useKernel();
  const { owner } = useMe();
  const router = useRouter();
  const reader = useScreenReader();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { marketplace, error, reload } = useMarketplace(url, owner);
  const { marketplaces } = useMarketplaces(here, Boolean(here));
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>();
  const [reading, setReading] = useState(false);
  const refresh = () => {
    if (reading) return;
    setReading(true);
    void reload().finally(() => setReading(false));
  };
  const all = (marketplace?.offers ?? []).filter(
    (offer) => !from || offer.index === from,
  );
  const used = extensionCategories.filter((one) =>
    all.some((offer) => offer.card?.categories.includes(one.id)),
  );
  const offers = all
    .filter(matches(query))
    .filter((offer) => !category || offer.card?.categories.includes(category))
    .sort((a, b) => order[offerAction(a)] - order[offerAction(b)]);
  const own = marketplaces?.find((one) => one.url === from);
  const failed = marketplace?.errors.filter(
    (one) => !from || one.index === from,
  );
  const chip = (label: string, on: boolean, choose: () => void) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={choose}
      className={cn(
        "min-h-9 justify-center rounded-full px-3.5",
        on ? "bg-foreground" : "bg-foreground/6 active:bg-foreground/12",
      )}
    >
      <Text className={cn("text-[14.5px]", on && "text-background")}>
        {label}
      </Text>
    </Pressable>
  );
  return (
    <Screen
      back
      title={from ? marketplaceName(from, marketplace) : "Marketplaces"}
      subtitle={
        own?.computer ? "Kept on this computer" : from && new URL(from).host
      }
      action={
        <View className="flex-row">
          {reader ? (
            <BarButton
              icon={RefreshCwIcon}
              label="Refresh marketplace"
              onPress={refresh}
            />
          ) : null}
          {from && own && !own.computer && owner ? (
            <Menu
              label="More"
              items={[
                {
                  title: "Copy its address",
                  icon: "copy",
                  onPress: () => void Clipboard.setStringAsync(from),
                },
                { divider: true } as never,
                {
                  title: "Take it off the list",
                  icon: "trash-2",
                  tone: "danger",
                  onPress: () =>
                    Alert.alert("Take it off the list?", undefined, [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Take off",
                        style: "destructive",
                        onPress: () =>
                          void removeMarketplace(here ?? url, from).then(() =>
                            router.back(),
                          ),
                      },
                    ]),
                },
              ]}
            />
          ) : null}
        </View>
      }
    >
      <LegendList
        style={{ flex: 1 }}
        data={offers}
        extraData={marketplace}
        estimatedItemSize={70}
        keyExtractor={(offer) => offer.index + ":" + offer.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: 4, paddingBottom: 56 }}
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl refreshing={reading} onRefresh={refresh} />
        }
        ListHeaderComponent={
          <View className="gap-3.5 pb-3.5">
            <View className="px-4">
              <SearchField
                value={query}
                onChange={setQuery}
                label="Find an extension"
              />
            </View>
            {used.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flexGrow: 0 }}
                contentContainerClassName="gap-2 px-4"
              >
                {chip("Everything", !category, () => setCategory(undefined))}
                {used.map((one) =>
                  chip(one.name, category === one.id, () =>
                    setCategory(one.id),
                  ),
                )}
              </ScrollView>
            ) : null}
            {[error, ...(failed?.map((one) => one.error) ?? [])]
              .filter(Boolean)
              .map((words) => (
                <Text key={words} className="px-4 text-[15px] text-destructive">
                  {words}
                </Text>
              ))}
          </View>
        }
        renderItem={({ item: offer }) => (
          <OfferRow
            key={offer.index + offer.id}
            offer={offer}
            marketplace={marketplace}
            named={!from}
          />
        )}
        ListEmptyComponent={
          marketplace ? (
            <Text className="px-4 text-[15px] text-faint">
              {query || category ? "Nothing like that here." : "Nothing yet."}
            </Text>
          ) : null
        }
      />
    </Screen>
  );
}
