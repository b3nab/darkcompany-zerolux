import { useRouter } from "expo-router";
import type { Href } from "expo-router";
import {
  ChevronRightIcon,
  GaugeIcon,
  PhoneIcon,
  BlocksIcon,
  SettingsIcon,
  UserPlusIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { Pressable, ScrollView, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  headline,
  useExtensions,
  useSubscriptions,
  useUiPieces,
} from "@zerolux/chat";
import { pieceIcon } from "@/components/extension-view";
import { ActorMark } from "@/components/member";
import { Screen } from "@/components/screen";
import { Row, Section } from "@/components/settings";
import { Text } from "@/components/ui/text";
import { useSession } from "../../src/kernel";
import { mirror } from "@/src/direction";
import { useMe } from "../../src/me";

/** The rest of the workspace: its pages, then what it is made of, then you. */
export default function More() {
  const router = useRouter();
  const { me, email, owner } = useMe();
  const { url, capabilities } = useSession();
  const pages = useUiPieces("page", url);
  const { extensions } = useExtensions(url);
  const { subscriptions } = useSubscriptions();
  const [faint, ink] = useCSSVariable([
    "--color-faint",
    "--color-foreground",
  ]).map(String);
  const go = (href: Href) => () => router.push(href);
  const next = (
    <ChevronRightIcon
      style={mirror}
      color={faint}
      size={17}
      strokeWidth={1.8}
    />
  );
  const proposed = extensions?.filter((one) => one.proposed_by).length ?? 0;
  const place = (key: string, Icon: LucideIcon, label: string, href: Href) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={go(href)}
      className="w-1/4 items-center gap-1.5 py-2 active:opacity-60"
    >
      <View className="size-15 items-center justify-center rounded-[18px] bg-foreground/6">
        <Icon color={ink} size={25} strokeWidth={1.6} />
      </View>
      <Text numberOfLines={1} className="px-0.5 text-center text-[13px]">
        {label}
      </Text>
    </Pressable>
  );
  return (
    <Screen title="More">
      <ScrollView
        contentContainerClassName="gap-6 px-4 pt-1 pb-10"
        contentInsetAdjustmentBehavior="automatic"
      >
        <View className="flex-row flex-wrap">
          {pages.map((piece) =>
            place(
              `${piece.extension}/${piece.name}`,
              pieceIcon(piece),
              piece.title,
              {
                pathname: "/piece",
                params: {
                  extension: piece.extension,
                  name: piece.name,
                  space: "page",
                },
              },
            ),
          )}
          {capabilities.includes("meetings-v1")
            ? place("meetings", PhoneIcon, "Meetings", "/meetings")
            : null}
        </View>
        <Section>
          <Row
            icon={BlocksIcon}
            label="Extensions"
            onPress={go("/extensions")}
            trailing={
              <>
                {proposed ? (
                  <Text className="text-[15px] font-semibold text-attention">
                    {proposed}
                  </Text>
                ) : null}
                {next}
              </>
            }
          />
          <Row
            icon={GaugeIcon}
            label="Plans and usage"
            onPress={go("/usage")}
            trailing={
              <>
                <Text className="text-[15px] text-faint">
                  {subscriptions
                    ?.flatMap((plan) => {
                      const main = headline(plan);
                      return main ? [`${Math.round(main.percent)}%`] : [];
                    })
                    .slice(0, 3)
                    .join("  ")}
                </Text>
                {next}
              </>
            }
          />
          {owner ? (
            <Row
              icon={UserPlusIcon}
              label="Invite people"
              onPress={go("/invites")}
              trailing={next}
            />
          ) : null}
        </Section>
        <Section>
          {me ? (
            <Pressable
              onPress={go(`/member/${me.id}`)}
              accessibilityRole="button"
              accessibilityLabel="Your profile"
              className="min-h-15 flex-row items-center gap-3 px-3.5 py-2 active:bg-accent"
            >
              <ActorMark kind="human" name={me.name} size="md" />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-[16px] font-medium">
                  {me.name}
                </Text>
                {email ? (
                  <Text numberOfLines={1} className="text-[14px] text-faint">
                    {email}
                  </Text>
                ) : null}
              </View>
              {next}
            </Pressable>
          ) : null}
          <Row
            icon={SettingsIcon}
            label="Settings"
            onPress={go("/settings")}
            trailing={next}
          />
        </Section>
      </ScrollView>
    </Screen>
  );
}
