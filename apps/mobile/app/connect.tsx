import { View } from "react-native";
import { Wordmark } from "@/components/brand";
import { FieldScroll } from "@/components/field-scroll";
import { ConnectForm } from "@/components/connect-form";
import { SafeArea } from "@/components/ui/native";
import { Text } from "@/components/ui/text";
import { useKernel } from "../src/kernel";

/** The first run: where the kernel is, by its address or an invitation link. */
export default function Connect() {
  const kernel = useKernel();
  if (kernel.url === undefined)
    return (
      <SafeArea className="flex-1 justify-center bg-background p-6">
        <Text>Opening the saved workspaces…</Text>
      </SafeArea>
    );
  return (
    <SafeArea className="flex-1 bg-background">
      <FieldScroll contentContainerClassName="grow justify-center gap-4 p-6">
        <Wordmark height={22} />
        <Text className="text-[28px] font-semibold tracking-tight">
          Connect to ZeroLux
        </Text>
        {kernel.error ? (
          <Text className="text-[15px] text-destructive">{kernel.error}</Text>
        ) : null}
        <View>
          <ConnectForm />
        </View>
      </FieldScroll>
    </SafeArea>
  );
}
