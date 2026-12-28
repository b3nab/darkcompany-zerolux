import { useRouter } from "expo-router";
import { Coming } from "@/components/coming";
import { FolderIcon } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { LegendList } from "@legendapp/list/react-native";
import {
  ago,
  hitKindLabels,
  listKinds,
  listRows,
  listSections,
  matchParts,
  startsAnywhere,
  useDayLines,
  useHistorySearch,
  useMeetings,
  useNativeSessions,
} from "@zerolux/chat";
import type { ListKind, ListRow, ListSection } from "@zerolux/chat";
import type { MenuEntry } from "@zerolux/ui";
import { Menu } from "@/components/action-menu";
import { ConversationRow } from "@/components/list-row";
import { Screen } from "@/components/screen";
import { SearchField } from "@/components/search-field";
import { Segmented } from "@/components/segmented";
import { WorkspaceButton } from "@/components/workspace-mark";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "@/src/kernel";
import { listView } from "@/src/list-view";
import { useMe } from "@/src/me";
import { openStarted } from "@/src/started";

type Item = { head: ListSection } | { row: ListRow };

/**
 * Everything one talks with, in one list: sessions with and without an agent, people, groups
 * and meetings. What waits comes first and says why, then what works, then the rest by day.
 */
export default function Conversations() {
  const { workspace, chat, url, hosts, actors, capabilities } = useSession();
  const { me, owner } = useMe();
  const router = useRouter();
  const { kind, folders } = listView.use();
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const opened = openStarted.use();
  const faint = String(useCSSVariable("--color-faint"));
  const starts = startsAnywhere(hosts.hosts, me?.id, owner);
  const meetings = useMeetings(
    capabilities.includes("meetings-v1"),
    url,
  ).meetings;
  // The harnesses' own sessions in the project's folder: read again as sessions come in or go.
  const project = useNativeSessions(
    true,
    chat.sessions.map((session) => session.id).join(),
    url,
  );
  const { lines, now } = useDayLines(chat);
  const items = useMemo(
    () =>
      listSections(
        listRows({
          chat,
          actors,
          me: me?.id,
          natives: project.sessions,
          meetings,
          kind,
          archived,
          opened,
          query,
        }),
        folders && !query.trim(),
      ).flatMap((head): Item[] => [
        { head },
        ...head.rows.map((row) => ({ row })),
      ]),
    [
      chat,
      actors,
      me?.id,
      project.sessions,
      meetings,
      kind,
      archived,
      opened,
      query,
      folders,
    ],
  );
  const show = (next: ListKind) => {
    setArchived(false);
    listView.set({ kind: next, folders: folders && next !== "chats" });
  };
  const begin: MenuEntry[] = [
    ...(starts
      ? [
          {
            title: "New session",
            icon: "square-terminal",
            onPress: () => router.push("/session/new"),
          },
        ]
      : []),
    {
      title: "New chat",
      icon: "message-square",
      onPress: () => router.push("/chat/new"),
    },
    {
      title: "Meet",
      icon: "phone",
      onPress: () => router.push("/meetings"),
    },
    ...(starts
      ? [
          { divider: true } as const,
          {
            title: "New agent",
            icon: "user-plus",
            onPress: () => router.push("/session/new?agent=new"),
          },
        ]
      : []),
  ];
  return (
    <Screen
      leading={<WorkspaceButton />}
      title={archived ? "Archived" : "Conversations"}
      action={
        <View className="flex-row">
          <Menu
            label="How it is listed"
            icon="list-filter"
            items={[
              {
                title: "By folder",
                icon: "folder",
                checked: folders,
                onPress: () =>
                  listView.set({
                    kind: folders ? kind : "sessions",
                    folders: !folders,
                  }),
              },
              {
                title: "Archived",
                icon: "archive",
                checked: archived,
                onPress: () => {
                  listView.set({ kind: "sessions", folders: false });
                  setArchived(!archived);
                },
              },
            ]}
          />
          <Menu label="New" icon="plus" items={begin} />
        </View>
      }
    >
      <View className="gap-2.5 px-4 pb-1">
        <SearchField value={query} onChange={setQuery} label="Search" />
        <Segmented
          options={(Object.keys(listKinds) as ListKind[]).map((id) => [
            id,
            listKinds[id],
          ])}
          value={kind}
          choose={show}
        />
      </View>
      <LegendList
        style={{ flex: 1 }}
        data={items}
        extraData={now}
        keyExtractor={(item) =>
          "head" in item ? `head:${item.head.key}` : item.row.key
        }
        getItemType={(item) => ("head" in item ? "head" : "row")}
        estimatedItemSize={71}
        contentContainerStyle={{ paddingBottom: 20 }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        ListFooterComponent={
          <>
            {!archived && project.error ? (
              <Text className="px-5 pt-3 text-[14px] text-destructive">
                {project.error}
              </Text>
            ) : null}
            {kind === "chats" ? null : (
              <HistoryResults query={query} kernel={url} />
            )}
          </>
        }
        ListEmptyComponent={
          !chat.known ? (
            <Coming rows={8} />
          ) : workspace ? (
            <Text className="px-5 pt-6 text-[15px] text-faint">
              {query.trim()
                ? "Nothing by that name."
                : archived
                  ? "Nothing archived."
                  : "Nothing here yet."}
            </Text>
          ) : null
        }
        renderItem={({ item }) =>
          "head" in item ? (
            <View className="h-10 flex-row items-end gap-2 px-4 pb-1.5">
              {item.head.folder ? (
                <FolderIcon color={faint} size={15} strokeWidth={1.7} />
              ) : null}
              <Text
                accessibilityRole="header"
                className={cn(
                  "text-[13.5px] text-faint",
                  item.head.key === "you" && "text-attention",
                )}
              >
                {item.head.title}
              </Text>
            </View>
          ) : (
            <ConversationRow
              row={item.row}
              lines={lines}
              now={now}
              toggle={
                item.row.started && !query.trim()
                  ? () =>
                      openStarted.set(
                        item.row.started!.open
                          ? openStarted
                              .current()
                              .filter((key) => key !== item.row.key)
                          : [...openStarted.current(), item.row.key],
                      )
                  : undefined
              }
            />
          )
        }
      />
    </Screen>
  );
}

/**
 * Under what matches, what the sessions you may read said and did that contains the words
 * typed, the latest first; a tap opens the session at that place.
 */
function HistoryResults({ query, kernel }: { query: string; kernel: string }) {
  const router = useRouter();
  const { results, truncated, error, searching, more, reading } =
    useHistorySearch(query, kernel);
  if (!query.trim()) return null;
  return (
    <View className="pt-4">
      <Text className="px-4 pb-1.5 text-[13.5px] text-faint">
        In what they said
      </Text>
      {error ? (
        <Text className="px-4 text-[14px] text-destructive">{error}</Text>
      ) : searching && !results ? (
        <Text className="px-4 text-[14px] text-faint">Searching…</Text>
      ) : results && !results.length ? (
        <Text className="px-4 text-[14px] text-faint">Nothing.</Text>
      ) : null}
      {results?.map((hit) => (
        <Pressable
          key={`${hit.session_id}:${hit.at}:${hit.kind}`}
          accessibilityRole="button"
          onPress={() =>
            router.push({
              pathname: "/session/[id]",
              params: { id: hit.session_id, at: String(hit.at) },
            })
          }
          className="gap-0.5 px-4 py-2.5 active:bg-accent"
        >
          <View className="flex-row items-baseline gap-2">
            <Text numberOfLines={1} className="shrink text-[15px] font-medium">
              {hit.title || "Untitled session"}
            </Text>
            <Text className="text-[12.5px] text-faint">
              {hitKindLabels[hit.kind]}
            </Text>
            {hit.time ? (
              <Text className="ml-auto text-[12.5px] text-faint">
                {ago(Date.parse(hit.time))}
              </Text>
            ) : null}
          </View>
          <Text
            numberOfLines={2}
            className="text-[14px] leading-[19px] text-muted-foreground"
          >
            {matchParts(hit.snippet, query).map((part, i) =>
              part.match ? (
                <Text
                  key={i}
                  className="bg-human/20 text-[14px] text-foreground"
                >
                  {part.text}
                </Text>
              ) : (
                part.text
              ),
            )}
          </Text>
        </Pressable>
      ))}
      {more ? (
        <Pressable
          accessibilityRole="button"
          disabled={reading}
          onPress={more}
          className="px-4 py-3 active:bg-accent"
        >
          <Text className="text-[15px] font-medium">More</Text>
        </Pressable>
      ) : null}
      {truncated ? (
        <Text className="px-4 pt-1 text-[13px] text-faint">
          Some sessions were not searched.
        </Text>
      ) : null}
    </View>
  );
}
