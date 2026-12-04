import { useRouter } from "expo-router";
import type { Href } from "expo-router";
import {
  BellIcon,
  ChevronRightIcon,
  LaptopIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  PlusIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  StoreIcon,
  UserIcon,
} from "lucide-react-native";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { useUiPieces } from "@zerolux/chat";
import { pieceIcon } from "@/components/extension-view";
import { Page, Row, Section } from "@/components/settings";
import { useAuthentication } from "../../src/auth";
import { useKernel, useSession } from "../../src/kernel";
import { useMe } from "../../src/me";

/**
 * The settings, one place for all of them: yours, this phone's, the workspace's and its
 * computers', each a page.
 */
export default function Settings() {
  const router = useRouter();
  const auth = useAuthentication();
  const { here, kernels } = useKernel();
  const { workspace, url, hosts } = useSession();
  const { me, owner } = useMe();
  // The sections the workspace's extensions bring, each a page of its own.
  const pieces = useUiPieces("settings", url);
  const multi = kernels.find((k) => k.kernel === here)?.multi;
  const faint = String(useCSSVariable("--color-faint"));
  const next = <ChevronRightIcon color={faint} size={18} strokeWidth={1.5} />;
  const go = (href: Href) => () => router.push(href);
  return (
    <Page title="Settings">
      <Section title="Account">
        {me ? (
          <Row
            icon={UserIcon}
            label="Profile"
            onPress={go(`/member/${me.id}`)}
            trailing={next}
          />
        ) : null}
        {auth?.identity ? (
          <Row
            icon={MonitorSmartphoneIcon}
            label="Devices"
            onPress={go("/settings/devices")}
            trailing={next}
          />
        ) : null}
      </Section>
      <Section title="This phone">
        <Row
          icon={PaletteIcon}
          label="Appearance"
          onPress={go("/settings/appearance")}
          trailing={next}
        />
        <Row
          icon={BellIcon}
          label="Notifications"
          onPress={go("/settings/notifications")}
          trailing={next}
        />
        <Row
          icon={ServerIcon}
          label="Kernels"
          onPress={go("/settings/kernels")}
          trailing={next}
        />
      </Section>
      {workspace && (owner || multi) ? (
        <Section title={workspace.workspace.name}>
          {owner ? (
            <Row
              icon={SlidersHorizontalIcon}
              label="General"
              onPress={go("/settings/general")}
              trailing={next}
            />
          ) : null}
          {owner
            ? pieces.map((piece) => (
                <Row
                  key={`${piece.extension}/${piece.name}`}
                  icon={pieceIcon(piece)}
                  label={piece.title}
                  onPress={go({
                    pathname: "/piece",
                    params: {
                      extension: piece.extension,
                      name: piece.name,
                      space: "settings",
                    },
                  })}
                  trailing={next}
                />
              ))
            : null}
          {multi ? (
            <Row
              icon={StoreIcon}
              label="Marketplaces"
              onPress={go("/marketplaces")}
              trailing={next}
            />
          ) : null}
        </Section>
      ) : null}
      {hosts.hosts ? (
        <Section title="Computers">
          {hosts.hosts.map((host) => (
            <Row
              key={host.id}
              icon={LaptopIcon}
              label={host.name}
              onPress={go(`/settings/computer/${host.id}`)}
              trailing={
                <View className="flex-row items-center gap-2.5">
                  {host.here || host.online ? (
                    <View
                      accessibilityLabel="Online"
                      className="size-1.5 rounded-full bg-success"
                    />
                  ) : null}
                  {next}
                </View>
              }
            />
          ))}
          <Row
            icon={PlusIcon}
            label="Add a computer"
            onPress={go("/settings/add-computer")}
          />
        </Section>
      ) : null}
    </Page>
  );
}
