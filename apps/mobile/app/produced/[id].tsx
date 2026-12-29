import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { FolderSearchIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  producedLabels,
  producedLetters,
  producedGroups,
  producedPath,
  sessionName,
  STORAGE,
  storedPlaces,
  useProduced,
  useStorage,
  useUiPieces,
} from "@zerolux/chat";
import type { ProducedFile, StoredPlace } from "@zerolux/chat";
import { LegendList } from "@legendapp/list/react-native";
import { Eyebrow } from "@/components/meter";
import { Screen } from "@/components/screen";
import { Segmented } from "@/components/segmented";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "@/src/kernel";
import { pageRoute } from "@/src/page";

const tones: Record<ProducedFile["change"], string> = {
  added: "text-success",
  modified: "text-attention",
  deleted: "text-destructive",
  written: "text-agent-foreground",
};

/**
 * What a session produced: the files its harness's own tools wrote or changed, by day, and
 * apart those Storage holds. Opened from its agent's thread, what the agent produced across
 * all its sessions, or this one's. A row opens the file as its session reads it. Its header
 * opens the session's folder, to look through all its files.
 */
export default function ProducedPage() {
  const { id, thread } = useLocalSearchParams<{
    id: string;
    /** Opened from the agent's thread: its sessions together, or this one. */
    thread?: string;
  }>();
  const { chat, url, workspace } = useSession();
  const router = useRouter();
  const muted = String(useCSSVariable("--color-muted-foreground"));
  const session = chat.sessions.find((s) => s.id === id);
  const actor = (thread && session?.actor_id) || undefined;
  const [whose, setWhose] = useState<"session" | "agent">(
    thread ? "agent" : "session",
  );
  const { produced, error } = useProduced(
    whose === "agent" && actor ? { actor } : { session: id },
    session?.output_at,
    url,
  );
  // Where Storage is installed, the files it holds are listed apart.
  const { available: storage } = useStorage(url);
  const [stored, setStored] = useState<StoredPlace[]>([]);
  const files = produced?.files;
  useEffect(() => {
    if (!storage || !files?.length) return setStored([]);
    let current = true;
    storedPlaces(
      files.map((file) => file.path),
      url,
    ).then(
      (found) => current && setStored(found),
      () => current && setStored([]),
    );
    return () => {
      current = false;
    };
  }, [storage, files, url]);
  const groups = producedGroups(files ?? [], stored);
  // Each day is a card, its rows drawn as they are seen.
  const rows: {
    file: ProducedFile;
    place?: StoredPlace;
    /** Said over the first of a card. */
    title?: string;
    first: boolean;
    last: boolean;
  }[] = [];
  const card = (
    title: string,
    files: { file: ProducedFile; place?: StoredPlace }[],
  ) =>
    files.forEach((one, i) =>
      rows.push({
        ...one,
        title: i ? undefined : title,
        first: !i,
        last: i === files.length - 1,
      }),
    );
  groups.days.forEach(({ day, files }) =>
    card(
      day,
      files.map((file) => ({ file })),
    ),
  );
  card("In Storage", groups.stored);
  const said =
    error || (produced && (!produced.files.length || !produced.complete));
  // Storage's own page of files, where the workspace has it: what it holds opens there.
  const page = useUiPieces("page", url).some(
    (piece) => piece.extension === STORAGE && piece.name === "files",
  );
  const open = (file: ProducedFile) => {
    const path = producedPath(file);
    if (file.change !== "deleted" && path !== file.path)
      return router.push({
        pathname: "/file/[id]",
        params: { id: file.session_id, path },
      });
    Alert.alert(producedLabels[file.change], file.path, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Copy path",
        onPress: () => void Clipboard.setStringAsync(file.path),
      },
    ]);
  };
  const row = (
    file: ProducedFile,
    shown = producedPath(file),
    press = () => open(file),
  ) => (
    <Pressable
      key={`${file.session_id}:${file.path}`}
      accessibilityRole="button"
      accessibilityLabel={`${producedLabels[file.change]}, ${shown}`}
      onPress={press}
      className="flex-row items-center gap-3 px-4 py-2.5 active:bg-accent"
    >
      <Text
        className={cn("min-w-3 font-mono text-[12.5px]", tones[file.change])}
      >
        {producedLetters[file.change]}
      </Text>
      <Text
        className={cn(
          "flex-1 font-mono text-[13px]",
          file.change === "deleted" && "text-faint line-through",
        )}
        numberOfLines={1}
        ellipsizeMode="head"
      >
        {shown}
      </Text>
    </Pressable>
  );
  return (
    <Screen
      back
      title="Produced"
      subtitle={
        session && workspace
          ? sessionName(session, workspace.actors)
          : undefined
      }
      action={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Files"
          onPress={() => router.push(`/files/${id}`)}
          hitSlop={6}
          className="size-10 items-center justify-center rounded-full active:bg-accent"
        >
          <FolderSearchIcon color={muted} size={20} strokeWidth={1.5} />
        </Pressable>
      }
    >
      {actor ? (
        <View className="px-5 pt-3">
          <Segmented<"session" | "agent">
            options={[
              ["session", "This session"],
              ["agent", "All sessions"],
            ]}
            value={whose}
            choose={setWhose}
          />
        </View>
      ) : null}
      <LegendList
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={({ file }) => file.session_id + ":" + file.path}
        estimatedItemSize={40}
        contentContainerStyle={{
          paddingLeft: 20,
          paddingRight: 20,
          paddingTop: 16,
          paddingBottom: 40,
        }}
        ListHeaderComponent={
          <View className="gap-5">
            {error ? (
              <Text className="text-[15px] text-destructive">{error}</Text>
            ) : null}
            {produced && !produced.files.length ? (
              <Text className="text-[15px] text-muted-foreground">
                Nothing produced yet.
              </Text>
            ) : null}
            {produced && !produced.complete ? (
              <Text className="text-[13.5px] text-faint">
                Some changes were not recorded.
              </Text>
            ) : null}
          </View>
        }
        renderItem={({ item: { file, place, title, first, last }, index }) => (
          <>
            {first && (index || said) ? <View className="h-5" /> : null}
            {title ? (
              <View className="pb-2">
                <Eyebrow>{title}</Eyebrow>
              </View>
            ) : null}
            <View
              className={cn(
                "border-x border-border bg-card",
                first && "rounded-t-xl border-t pt-1",
                last && "rounded-b-xl border-b pb-1",
              )}
            >
              {place
                ? row(
                    file,
                    `${place.name}/${place.path}`,
                    page
                      ? () =>
                          router.push(
                            pageRoute(STORAGE, "files", {
                              location: place.location,
                              path: place.path,
                            }),
                          )
                      : undefined,
                  )
                : row(file)}
            </View>
          </>
        )}
      />
    </Screen>
  );
}
