import { useRouter } from "expo-router";
import { Coming } from "@/components/coming";
import { FolderIcon, SquarePenIcon } from "lucide-react-native";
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
import { BarButton, Screen } from "@/components/screen";
import { SearchField } from "@/components/search-field";
import { Segmented } from "@/components/segmented";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "@/src/kernel";
import { listView } from "@/src/list-view";
import { useMe } from "@/src/me";
import { openStarted } from "@/src/started";

type HistoryHit = NonNullable<
  ReturnType<typeof useHistorySearch>["results"]
>[number];
type Item =
  | { head: ListSection }
  | { row: ListRow }
  | { hit: HistoryHit }
  | { history: true };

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
    useMemo(
      () =>
        chat.sessions
          .map((session) => session.id)
          .sort()
          .join(),
      [chat.sessions],
    ),
    url,
  );
  const { lines, now } = useDayLines(chat);
  const rows = useMemo(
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

  const search = kind === "chats" ? "" : query.trim();
  const { results, truncated, error, searching, more, reading } =
    useHistorySearch(search, url);
  const notice = archived ? "" : project.error;
  const items = useMemo<Item[]>(
    () =>
      search || notice
        ? [
            ...rows,
            { history: true },
            ...(results ?? []).map((hit) => ({ hit })),
          ]
        : rows,
    [rows, search, results, notice, error],
  );
  const show = (next: ListKind) => {
    setArchived(false);
    listView.set({ kind: next, folders: folders && next !== "chats" });
  };
  const begin: MenuEntry[] = [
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
          {starts ? (
            <BarButton
              icon={SquarePenIcon}
              label="New session"
              onPress={() => router.push("/session/new")}
            />
          ) : null}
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
          "head" in item
            ? `head:${item.head.key}`
            : "row" in item
              ? item.row.key
              : "hit" in item
                ? `hit:${item.hit.session_id}:${item.hit.at}:${item.hit.kind}`
                : "history"
        }
        getItemType={(item) =>
          "head" in item
            ? "head"
            : "row" in item
              ? "row"
              : "hit" in item
                ? "hit"
                : "history"
        }
        estimatedItemSize={71}
        contentContainerStyle={{ paddingBottom: 20 }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        ListFooterComponent={
          <>
            {more ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: reading, busy: reading }}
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
          </>
        }
        ListHeaderComponent={
          rows.length ? null : !chat.known ? (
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
            <View className="min-h-10 flex-row items-end gap-2 px-4 pb-1.5">
              {item.head.folder ? (
                <FolderIcon color={faint} size={15} strokeWidth={1.7} />
              ) : null}
              <Text
                accessibilityRole="header"
                className={cn(
                  "shrink text-[13.5px] text-faint",
                  item.head.key === "you" && "text-attention",
                )}
              >
                {item.head.title}
              </Text>
            </View>
          ) : "history" in item ? (
            <>
              {notice ? (
                <Text className="px-5 pt-3 text-[14px] text-destructive">
                  {notice}
                </Text>
              ) : null}
              {search ? (
                <View className="pt-4">
                  <Text className="px-4 pb-1.5 text-[13.5px] text-faint">
                    In what they said
                  </Text>
                  {error ? (
                    <Text className="px-4 text-[14px] text-destructive">
                      {error}
                    </Text>
                  ) : searching && !results ? (
                    <Text className="px-4 text-[14px] text-faint">
                      Searching…
                    </Text>
                  ) : results && !results.length ? (
                    <Text className="px-4 text-[14px] text-faint">
                      Nothing.
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </>
          ) : "hit" in item ? (
            <HistoryRow hit={item.hit} query={search} />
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

/** One match in a session's history. A tap opens its record there. */
function HistoryRow({ hit, query }: { hit: HistoryHit; query: string }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: "/session/[id]",
          params: { id: hit.session_id, at: String(hit.at) },
        })
      }
      className="gap-0.5 px-4 py-2.5 active:bg-accent"
    >
      <View className="flex-row flex-wrap items-baseline gap-2">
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
            <Text key={i} className="bg-human/20 text-[14px] text-foreground">
              {part.text}
            </Text>
          ) : (
            part.text
          ),
        )}
      </Text>
    </Pressable>
  );
}
