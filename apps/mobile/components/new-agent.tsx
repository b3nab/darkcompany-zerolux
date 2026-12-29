import { useRouter } from "expo-router";
import { BotIcon } from "lucide-react-native";
import { Pressable } from "react-native";
import { useCSSVariable } from "uniwind";
import { startsAnywhere } from "@zerolux/chat";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

/**
 * A screen's way to a new agent, for who can start one: its session starts on the kernel's
 * computer, if theirs or open to them, or on one of their own. `labeled`: a button that says
 * it, where it is the one thing a screen offers.
 */
export function NewAgent({ labeled = false }: { labeled?: boolean }) {
  const { hosts } = useSession();
  const { me, owner } = useMe();
  const router = useRouter();
  const [ink, onPrimary] = useCSSVariable([
    "--color-foreground",
    "--color-primary-foreground",
  ]).map(String);
  if (!startsAnywhere(hosts.hosts, me?.id, owner)) return null;
  const open = () => router.push("/session/new?agent=new");
  if (labeled)
    return (
      <Button onPress={open} className="self-start">
        <BotIcon color={onPrimary} size={18} strokeWidth={1.75} />
        <Text>New agent</Text>
      </Button>
    );
  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel="New agent"
      hitSlop={8}
      className="size-10 items-center justify-center rounded-full active:bg-accent"
    >
      <BotIcon color={ink} size={22} strokeWidth={1.5} />
    </Pressable>
  );
}
