import { useRouter } from "expo-router";
import { CheckIcon, LaptopIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { marketplaceName, offerAction } from "@zerolux/chat";
import type { Marketplace, MarketplaceOffer } from "@zerolux/chat";
import { ExtensionIcon } from "@/components/extensions";
import { WorkspaceMark } from "@/components/workspace-mark";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useMe } from "@/src/me";

/** A marketplace's own mark: its first letter, or this computer. */
export function MarketMark({ index, name }: { index: string; name: string }) {
  const muted = String(useCSSVariable("--color-muted-foreground"));
  return index.startsWith("file:") ? (
    <View className="size-7 items-center justify-center rounded-[7px] bg-foreground/7">
      <LaptopIcon color={muted} size={16} strokeWidth={1.7} />
    </View>
  ) : (
    <WorkspaceMark id={index} name={name} size="sm" />
  );
}

/** An extension one can have: what it is, where it comes from, and getting it. */
export function OfferRow({
  offer,
  marketplace,
  named,
}: {
  offer: MarketplaceOffer;
  marketplace?: Marketplace;
  /** Which marketplace it is in, where several are shown. */
  named: boolean;
}) {
  const router = useRouter();
  const { owner } = useMe();
  const faint = String(useCSSVariable("--color-faint"));
  const action = offerAction(offer);
  const params = { id: offer.id, index: offer.index };
  return (
    <View className="flex-row flex-wrap items-center gap-3.5 px-4 py-2.5">
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: "/extensions/[id]", params })}
        className="min-w-40 flex-1 flex-row items-center gap-3.5 active:bg-accent"
      >
        <ExtensionIcon id={offer.id} name={offer.name} card={offer.card} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="text-[16px] font-medium">
            {offer.name}
          </Text>
          <Text
            numberOfLines={2}
            className="text-[14px] leading-[18.5px] text-muted-foreground"
          >
            {offer.description}
          </Text>
          <Text numberOfLines={1} className="text-[13px] text-faint">
            {named
              ? marketplaceName(offer.index, marketplace)
              : offer.publisher}
          </Text>
        </View>
      </Pressable>
      {action === "installed" ? (
        <View className="flex-row items-center gap-1">
          <CheckIcon color={faint} size={15} strokeWidth={2} />
          <Text className="text-[14px] text-faint">Here</Text>
        </View>
      ) : owner ? (
        <Button
          size="sm"
          accessibilityLabel={`${action === "update" ? "Update" : "Install"} ${offer.name}`}
          variant={action === "update" ? "default" : "outline"}
          onPress={() => router.push({ pathname: "/consent", params })}
        >
          <Text>{action === "update" ? "Update" : "Install"}</Text>
        </Button>
      ) : null}
    </View>
  );
}
