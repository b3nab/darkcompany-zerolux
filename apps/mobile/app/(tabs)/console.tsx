import { useState } from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { ArchiveIcon, SquarePenIcon } from "lucide-react-native";
import { useCSSVariable } from "uniwind";
import { LegendList } from "@legendapp/list/react-native";
import {
  ago,
  consoleGroupLabels,
  consoleRows,
  consoleSessions,
  hitKindLabels,
  matchParts,
  nativeMatches,
  sessionMatches,
  startsAnywhere,
  useHistorySearch,
  useNativeSessions,
} from "@zerolux/chat";
import type { ConsoleGroup } from "@zerolux/chat";
import { Screen } from "@/components/screen";
import { WorkspaceButton } from "@/components/workspace-mark";
import { SearchField } from "@/components/search-field";
import { NativeRow, SessionRow } from "@/components/session";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../../src/kernel";
import { useMe } from "../../src/me";

/** How each group's heading reads: what needs you stands out, what runs is the agents', the days stay quiet. */
const groupTones: Partial<Record<ConsoleGroup, string>> = {
  needs: "text-attention",
  running: "text-agent-foreground",
};

/**
 * The Agent Console, a list of work, whether its harness runs now or not: the pinned sessions,
 * what needs you, what runs, then the rest by the day of their last work, the project's own
 * sessions among them; the ones put away on request, in place of the others. A delegated
 * session stays under the one that started it. The pen starts a new session, with or without
 * an agent.
 */
export default function Console() {
  const { workspace, chat, url, hosts } = useSession();
  // Sessions start on the kernel's computer: its person's, or open to you.
  const { me, owner } = useMe();
  const starts = startsAnywhere(hosts.hosts, me?.id, owner);
  const router = useRouter();
  const ink = String(useCSSVariable("--color-foreground"));
  const muted = String(useCSSVariable("--color-muted-foreground"));
  // The sessions put away, in place of the others.
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const actors = workspace?.actors ?? [];
  // What is typed narrows the list.
  const sessions = consoleSessions(
    chat.sessions.filter((session) => sessionMatches(session, actors, query)),
  );
  // The harnesses' own sessions in the project's folder: read again as sessions come in or go.
  const project = useNativeSessions(
    true,
    chat.sessions.map((session) => session.id).join(),
    url,
  );
  const rows = consoleRows({
    sessions: archived
      ? sessions.archived
      : [...sessions.live, ...sessions.stopped],
    approvals: chat.approvals,
    chat,
    natives: archived
      ? []
      : project.sessions.filter((native) => nativeMatches(native, query)),
    live: !archived,
  });
  return (
    <Screen
      leading={<WorkspaceButton />}
      title="Console"
      action={
        starts ? (
          <Pressable
            onPress={() => router.push("/session/new")}
            accessibilityRole="button"
            accessibilityLabel="New session"
            hitSlop={8}
            className="size-10 items-center justify-center rounded-sm active:bg-accent"
          >
            <SquarePenIcon color={ink} size={22} strokeWidth={1.5} />
          </Pressable>
        ) : undefined
      }
    >
      <View className="mx-5 mb-2.5 flex-row items-center gap-2">
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search sessions"
          className="flex-1"
        />
        <Pressable
          onPress={() => setArchived(!archived)}
          accessibilityRole="button"
          accessibilityLabel="Archived"
          accessibilityState={{ selected: archived }}
          hitSlop={4}
          className={cn(
            "size-10 items-center justify-center rounded-md border border-border active:bg-accent",
            archived && "bg-accent",
          )}
        >
          <ArchiveIcon
            color={archived ? ink : muted}
            size={18}
            strokeWidth={1.5}
          />
        </Pressable>
      </View>
      <LegendList
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={(row) => row.key}
        estimatedItemSize={60}
        contentContainerStyle={{ paddingBottom: 16 }}
        // Under the screen's header, so the tabs leave its inset to it: the bar clears the last row.
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        ListFooterComponent={
          <>
            {!archived && project.error ? (
              <Text className="px-5 pt-3 text-sm text-destructive">
                {project.error}
              </Text>
            ) : null}
            <HistoryResults query={query} kernel={url} />
          </>
        }
        ListEmptyComponent={
          <Text className="p-5 text-base leading-6 text-faint">
            {query.trim()
              ? "No session matches."
              : archived
                ? "Nothing archived."
                : "No sessions yet."}
          </Text>
        }
        renderItem={({ item, index }) => {
          const here = item.group;
          return (
            <View>
              {here && (index === 0 || rows[index - 1]!.group !== here) ? (
                <View className="flex-row items-center justify-between px-5 pt-4 pb-1">
                  <Text
                    accessibilityRole="header"
                    className={cn(
                      "font-mono text-[11px] tracking-wider uppercase",
                      groupTones[here] ?? "text-faint",
                    )}
                  >
                    {consoleGroupLabels[here]}
                  </Text>
                  <Text className="font-mono text-[11px] text-faint">
                    {rows.filter((row) => row.group === here).length}
                  </Text>
                </View>
              ) : null}
              {item.kind === "native" ? (
                <NativeRow native={item.native} />
              ) : (
                <SessionRow
                  session={item.session}
                  agent={actors.find((a) => a.id === item.session.actor_id)}
                  attention={item.attention}
                  at={item.at}
                  depth={item.depth}
                  asks={chat.approvals.find(
                    (a) =>
                      a.session_id === item.session.id &&
                      a.status === "pending",
                  )}
                />
              )}
            </View>
          );
        }}
      />
    </Screen>
  );
}

/**
 * Under the sessions that match, what the sessions you may read said and did that contains the
 * words typed, the latest first; a tap opens the session at that place.
 */
function HistoryResults({ query, kernel }: { query: string; kernel: string }) {
  const router = useRouter();
  const { results, truncated, error, searching } = useHistorySearch(
    query,
    kernel,
  );
  if (!query.trim()) return null;
  return (
    <View className="gap-1 pt-4">
      <Text className="px-5 pb-1 font-mono text-[11px] tracking-wider text-faint uppercase">
        In their history
      </Text>
      {error ? (
        <Text className="px-5 text-sm text-destructive">{error}</Text>
      ) : searching && !results ? (
        <Text className="px-5 text-sm text-faint">Searching…</Text>
      ) : results && !results.length ? (
        <Text className="px-5 text-sm text-faint">No matches.</Text>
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
          className="gap-0.5 px-5 py-2 active:bg-accent"
        >
          <View className="flex-row items-baseline gap-2">
            <Text numberOfLines={1} className="shrink text-sm font-medium">
              {hit.title || "Untitled session"}
            </Text>
            <Text className="font-mono text-[11px] text-faint">
              {hitKindLabels[hit.kind]}
            </Text>
            {hit.time ? (
              <Text className="ml-auto font-mono text-[11px] text-faint">
                {ago(Date.parse(hit.time))}
              </Text>
            ) : null}
          </View>
          <Text numberOfLines={2} className="text-[13px] text-muted-foreground">
            {matchParts(hit.snippet, query).map((part, i) =>
              part.match ? (
                <Text key={i} className="bg-primary/25 text-foreground">
                  {part.text}
                </Text>
              ) : (
                part.text
              ),
            )}
          </Text>
        </Pressable>
      ))}
      {truncated ? (
        <Text className="px-5 pt-1 text-xs text-faint">
          Some sessions were not searched.
        </Text>
      ) : null}
    </View>
  );
}
