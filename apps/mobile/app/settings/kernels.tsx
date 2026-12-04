import { View } from "react-native";
import { Kernels } from "@/components/kernels";
import { Page, Section } from "@/components/settings";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useKernel, useSession } from "../../src/kernel";

const realtime = {
  live: "Kernel · live",
  connecting: "Kernel · connecting…",
  offline: "Kernel · realtime offline",
};

/** The kernel this phone is on now, and every kernel it keeps, with their workspaces. */
export default function KernelSettings() {
  const { here } = useKernel();
  const { chat, version } = useSession();
  return (
    <Page title="Kernels">
      <Section title="Connection">
        <View className="gap-1 px-4 py-3">
          <View className="flex-row items-center gap-2">
            <View
              className={cn(
                "size-1.5 rounded-full",
                chat.realtime === "live"
                  ? "bg-success"
                  : chat.realtime === "connecting"
                    ? "bg-faint"
                    : "bg-destructive",
              )}
            />
            <Text className="font-mono text-[13px] text-muted-foreground">
              {realtime[chat.realtime]}
            </Text>
          </View>
          <Text className="font-mono text-[13px] text-faint">
            {here ? new URL(here).host : ""}
            {version ? ` · v${version}` : ""}
          </Text>
        </View>
      </Section>
      <Kernels />
    </Page>
  );
}
