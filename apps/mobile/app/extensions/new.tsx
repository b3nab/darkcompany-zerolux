import { useRouter } from "expo-router";
import {
  BotIcon,
  CheckIcon,
  FileCodeIcon,
  FolderOpenIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  errorMessage,
  extensionsNotice,
  harnessLabels,
  loadExtensionFolder,
  request,
} from "@zerolux/chat";
import type { Harness } from "@zerolux/chat";
import { ChoicePill } from "@/components/action-menu";
import { FieldScroll } from "@/components/field-scroll";
import { FolderInput } from "@/components/folder-input";
import { Screen } from "@/components/screen";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { ownAgents } from "@/src/home";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

type Way = "agent" | "start" | "folder";
const ways: [Way, LucideIcon, string, string][] = [
  [
    "agent",
    BotIcon,
    "Tell an agent",
    "Say what it should do; it writes it and proposes it to you",
  ],
  [
    "start",
    FileCodeIcon,
    "Write it yourself",
    "A folder with a first draft that already runs",
  ],
  ["folder", FolderOpenIcon, "Open a folder", "One you or someone else began"],
];
const brings = [
  ["page", "A page", "With its icon among the others"],
  ["home", "A widget", "For anyone's home"],
  ["session", "A panel", "Beside sessions"],
  ["message", "An action", "On messages"],
  ["tools", "Tools", "Your agents can use"],
] as const;

/** Making one: told to an agent, from a first draft, or from a folder one has. */
export default function NewExtension() {
  const { chat, actors, url } = useSession();
  const { me } = useMe();
  const router = useRouter();
  const [way, setWay] = useState<Way>("agent");
  const [words, setWords] = useState("");
  const [who, setWho] = useState("claude-code");
  const [name, setName] = useState("");
  const [parts, setParts] = useState<string[]>(["page"]);
  const [language, setLanguage] = useState<"typescript" | "python">(
    "typescript",
  );
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ink, muted] = useCSSVariable([
    "--color-foreground",
    "--color-muted-foreground",
  ]).map(String);
  const agents = ownAgents(actors, me?.id);
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const id = `${me?.name.toLowerCase() ?? "me"}.${slug || "name"}`;
  const act = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    work()
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  const ask = () =>
    act(async () => {
      const text = `Make a ZeroLux extension: ${words.trim()}`;
      const agent = agents.find((a) => a.id === who);
      if (agent) {
        const { session } = await chat.inputAgent(agent.id, text, {});
        return router.replace(`/session/${session.id}`);
      }
      const { session } = await chat.createSession({
        harness: who as Harness,
        workspace: "~/extensions",
      } as Parameters<typeof chat.createSession>[0]);
      void chat.input(session.id, text, "queue", [], 0).catch(() => {});
      router.replace(`/session/${session.id}`);
    });
  const start = () =>
    act(async () => {
      await request(url, "/extensions/new", {
        id,
        name: name.trim(),
        language,
        brings: parts,
        folder: folder || undefined,
      });
      extensionsNotice();
      router.replace("/extensions/yours");
    });
  const open = () =>
    act(async () => {
      await loadExtensionFolder(folder, url);
      extensionsNotice();
      router.replace("/extensions/yours");
    });
  return (
    <Screen back="close" title="New extension">
      <FieldScroll contentContainerClassName="gap-6 px-4 pt-2 pb-14">
        <View className="gap-2.5">
          {ways.map(([key, Icon, title, about]) => (
            <Pressable
              key={key}
              accessibilityRole="radio"
              accessibilityState={{ checked: way === key }}
              onPress={() => {
                void Haptics.selectionAsync();
                setWay(key);
              }}
              className={cn(
                "flex-row items-center gap-3.5 rounded-[18px] border bg-card px-4 py-3",
                way === key ? "border-foreground" : "border-border",
              )}
            >
              <Icon
                color={way === key ? ink : muted}
                size={22}
                strokeWidth={1.7}
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-[16px] font-medium">{title}</Text>
                <Text className="text-[14px] leading-[18.5px] text-faint">
                  {about}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
        {way === "agent" ? (
          <View className="gap-3">
            <TextInput
              multiline
              placeholderTextColor={muted}
              accessibilityLabel="What it should do"
              placeholder="A page with the customers, taken from our Stripe, and who wrote to us last"
              value={words}
              onChangeText={setWords}
              style={{ minHeight: 128, textAlignVertical: "top" }}
              className="rounded-[18px] border border-input bg-card px-4 py-3 font-sans text-[16px] leading-[22px] text-foreground"
            />
            <View className="flex-row items-center justify-between">
              <ChoicePill
                label="Who makes it"
                value={
                  agents.find((a) => a.id === who)?.name ??
                  harnessLabels[who as Harness]
                }
                items={[
                  ...(Object.keys(harnessLabels) as Harness[]).map((one) => ({
                    title: harnessLabels[one],
                    checked: one === who,
                    onPress: () => setWho(one),
                  })),
                  ...agents.map((a) => ({
                    title: a.name,
                    checked: a.id === who,
                    onPress: () => setWho(a.id),
                  })),
                ]}
              />
              <Button disabled={busy || !words.trim()} onPress={ask}>
                <Text>Make it</Text>
              </Button>
            </View>
          </View>
        ) : way === "start" ? (
          <View className="gap-6">
            <View className="gap-2">
              <Text className="text-[14px] text-faint">Name</Text>
              <Input
                accessibilityLabel="Name"
                placeholder="Customers"
                value={name}
                onChangeText={setName}
              />
              <Text className="text-[13.5px] text-faint">{id}</Text>
            </View>
            <View className="gap-1">
              <Text className="pb-1 text-[14px] text-faint">
                What it brings
              </Text>
              {brings.map(([key, title, about]) => {
                const on = parts.includes(key);
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    onPress={() =>
                      setParts(
                        on
                          ? parts.filter((part) => part !== key)
                          : [...parts, key],
                      )
                    }
                    className="min-h-13 flex-row items-center gap-3 active:opacity-60"
                  >
                    <View
                      className={cn(
                        "size-6 items-center justify-center rounded-lg border",
                        on ? "border-foreground bg-foreground" : "border-input",
                      )}
                    >
                      {on ? <Tick /> : null}
                    </View>
                    <View className="flex-1">
                      <Text className="text-[16px]">{title}</Text>
                      <Text className="text-[14px] text-faint">{about}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <View className="gap-2">
              <Text className="text-[14px] text-faint">Written in</Text>
              <Segmented
                options={[
                  ["typescript", "TypeScript"],
                  ["python", "Python"],
                ]}
                value={language}
                choose={setLanguage}
              />
            </View>
            <View className="gap-2">
              <Text className="text-[14px] text-faint">Folder</Text>
              <FolderInput
                value={folder || `~/extensions/${slug || "name"}`}
                onChange={setFolder}
              />
            </View>
            <Button disabled={busy || !slug || !parts.length} onPress={start}>
              <Text>Create it</Text>
            </Button>
          </View>
        ) : (
          <View className="gap-3">
            <FolderInput value={folder || null} onChange={setFolder} />
            <Button disabled={busy || !folder} onPress={open}>
              <Text>Open it</Text>
            </Button>
          </View>
        )}
        {error ? (
          <Text className="text-[15px] text-destructive">{error}</Text>
        ) : null}
      </FieldScroll>
    </Screen>
  );
}

function Tick() {
  const ground = String(useCSSVariable("--color-background"));
  return <CheckIcon color={ground} size={15} strokeWidth={2.8} />;
}
