import { useRouter } from "expo-router";
import { BotIcon } from "lucide-react-native";
import { Pressable } from "react-native";
import { useCSSVariable } from "uniwind";
import { startsAnywhere } from "@zerolux/chat";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

/**
 * A screen's way to a new agent, for who can start one: its session starts on the kernel's
 * computer, if theirs or open to them, or on one of their own.
 */
export function NewAgent() {
  const { hosts } = useSession();
  const { me, owner } = useMe();
  const router = useRouter();
  const ink = String(useCSSVariable("--color-foreground"));
  if (!startsAnywhere(hosts.hosts, me?.id, owner)) return null;
  return (
    <Pressable
      onPress={() => router.push("/session/new?agent=new")}
      accessibilityRole="button"
      accessibilityLabel="New agent"
      hitSlop={8}
      className="size-10 items-center justify-center rounded-sm active:bg-accent"
    >
      <BotIcon color={ink} size={22} strokeWidth={1.5} />
    </Pressable>
  );
}
