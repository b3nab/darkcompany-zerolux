import { Link, useRouter } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  View,
} from "react-native";
import {
  ChevronRightIcon,
  CircleDashedIcon,
  PinIcon,
} from "lucide-react-native";
import { useCSSVariable } from "uniwind";
import {
  delegatedBy,
  delegatedTo,
  errorMessage,
  folderName,
  harnessMarks,
  harnessLabels,
  rowState,
  rowTime,
  sessionComputer,
  sessionName,
  isWorking,
  sessionState,
  sessionStateLabels,
  sessionMenu,
  takeable,
  useReadAloud,
} from "@zerolux/chat";
import type {
  Actor,
  Approval,
  Attention,
  ChatSession,
  DiscoveredSession,
  RowState,
  SessionMenuActions,
} from "@zerolux/chat";
import type { MenuEntry } from "@zerolux/ui";
import { MenuLink } from "@/components/action-menu";
import { Fact, Lamp } from "@/components/member";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { rowLine } from "@/src/console-row";
import { useSession } from "@/src/kernel";
import { useAccess } from "@/src/me";
import { setDensity, useDensity } from "@/src/density";

/** Pin, archive, rename, share and budget a session, keeping the kernel's reason when it refuses. */
export function useOrganize(session: ChatSession) {
  const { chat } = useSession();
  const change = (update: Parameters<typeof chat.updateSession>[1]) =>
    void chat
      .updateSession(session.id, update)
      .catch((e) => Alert.alert("Not changed", errorMessage(e)));
  return {
    update: change,
    pinned: Boolean(session.pinned_at),
    archived: Boolean(session.archived_at),
    pin: () => change({ pinned: !session.pinned_at }),
    archive: () => change({ archived: !session.archived_at }),
    rename: (title: string) => change({ title: title.trim() }),
    /** Stops the session's turns at this cost in dollars; 0 lifts it. */
    budget: (usd: number) => change({ budget_usd: usd }),
  };
}

/** Stopping a session ends its agent's work: it asks first, wherever it is offered. */
const askStop = (name: string, stop: () => void) =>
  Alert.alert(`Stop ${name}?`, undefined, [
    { text: "Cancel", style: "cancel" },
    { text: "Stop", style: "destructive", onPress: stop },
  ]);

/**
 * The session's one menu, as its screen's "…" and a long press on its row offer it. Renaming
 * asks on iOS; Android has no prompt, and its About, where the title is, opens instead.
 */
export function useSessionMenu(
  session: ChatSession,
  more: Pick<SessionMenuActions, "open" | "ask" | "continueThere"> = {},
) {
  const organize = useOrganize(session);
  const { chat } = useSession();
  const access = useAccess(session);
  const density = useDensity();
  const readAloud = useReadAloud({ sessionId: session.id, own: access.mine });
  const router = useRouter();
  const title = session.title || "Untitled session";
  return sessionMenu(session, access, {
    ...more,
    rename: () =>
      Platform.OS === "ios"
        ? Alert.prompt(
            "Rename session",
            undefined,
            organize.rename,
            "plain-text",
            title,
          )
        : router.push({
            pathname: "/session/[id]",
            params: { id: session.id, about: "1" },
          }),
    update: organize.update,
    fork: () =>
      void chat.forkSession(session.id).then(
        ({ session: forked }) => router.push(`/session/${forked.id}`),
        (e: unknown) => Alert.alert("Not forked", errorMessage(e)),
      ),
    density,
    setDensity,
    readAloud,
    stop: () =>
      askStop(
        title,
        () =>
          void chat
            .stop(session.id)
            .catch((e) => Alert.alert("Not stopped", errorMessage(e))),
      ),
  }) as MenuEntry[];
}

/** A session's harness, as its short mark. */
function Harness({ harness }: { harness: ChatSession["harness"] }) {
  return (
    <Text
      accessibilityLabel={harnessLabels[harness] ?? harness}
      className="w-3 font-mono text-[10px] text-faint"
    >
      {harnessMarks[harness] ?? harness}
    </Text>
  );
}

/**
 * Under a session that started others: how many, and a tap to show or fold them, with the most
 * pressing of their states while they are folded.
 */
export function StartedToggle({
  depth,
  name,
  count,
  state,
  open,
  toggle,
}: {
  depth: number;
  name: string;
  count: number;
  state: RowState;
  open: boolean;
  toggle: () => void;
}) {
  const faint = String(useCSSVariable("--color-faint"));
  const many = `${count} ${count === 1 ? "session" : "sessions"}`;
  return (
    <Pressable
      onPress={toggle}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${open ? "Fold" : "Show"} the ${many} ${name} started`}
      hitSlop={4}
      className={cn(
        "flex-row items-center gap-1.5 self-start rounded-md py-1 pr-2 active:bg-accent",
        depth === 0 ? "pl-10" : "pl-14",
      )}
    >
      <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
        <ChevronRightIcon color={faint} size={14} strokeWidth={1.5} />
      </View>
      <Text className="text-[13px] text-faint">{many}</Text>
      {!open && state !== "idle" ? (
        <View className="w-4 items-center">
          <StateMark state={state} />
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * A Console row shows a spinner while working, amber for an open request, red for a
 * failure, and a quiet grey dot that says nothing when there is nothing to tell: its session
 * may be starting, or its harness may not say what it does. A project's own session has a
 * dashed mark.
 */
function StateMark({ state, native }: { state: RowState; native?: boolean }) {
  const [agent, faint] = useCSSVariable(["--color-agent", "--color-faint"]).map(
    String,
  );
  if (native)
    return (
      <View accessibilityLabel="Not in this workspace">
        <CircleDashedIcon color={faint} size={12} strokeWidth={2} />
      </View>
    );
  if (state === "running")
    return (
      <ActivityIndicator
        accessibilityLabel="Working"
        size="small"
        color={agent}
        style={{ transform: [{ scale: 0.6 }] }}
      />
    );
  if (state === "idle")
    return <View className="size-2 rounded-full bg-faint/50" />;
  return (
    <View
      accessibilityLabel={stateLabels[state]}
      className={cn(
        "size-2 rounded-full",
        state === "asks" && "bg-attention",
        state === "failed" && "bg-destructive",
        state === "unseen" && "bg-foreground",
      )}
    />
  );
}
const stateLabels: Record<Exclude<RowState, "idle">, string> = {
  running: "Working",
  asks: "Asks",
  failed: "Failed",
  unseen: "New",
};

/** A Console row's two lines: the title with the time at its right, and one line under it. */
function RowBody({
  title,
  time,
  bold,
  pinned,
  line,
  tone,
  harness,
}: {
  title: string;
  time?: number;
  bold: boolean;
  pinned?: boolean;
  line: string;
  tone?: "attention" | "destructive";
  harness: ChatSession["harness"];
}) {
  const faint = String(useCSSVariable("--color-faint"));
  return (
    <View className="min-w-0 flex-1 gap-0.5">
      <View className="flex-row items-center gap-2">
        <Harness harness={harness} />
        <Text
          numberOfLines={1}
          className={cn(
            "min-w-0 flex-1 text-[15px]",
            bold ? "font-semibold" : "text-foreground",
          )}
        >
          {title}
        </Text>
        {pinned ? <PinIcon color={faint} size={11} strokeWidth={2} /> : null}
        {time ? (
          <Text
            accessibilityLabel={new Date(time).toLocaleString()}
            className="font-mono text-[11px] text-faint"
          >
            {rowTime(time)}
          </Text>
        ) : null}
      </View>
      <Text
        numberOfLines={1}
        className={cn(
          "pl-5 text-[13px] text-muted-foreground",
          tone === "attention" && "text-attention",
          tone === "destructive" && "text-destructive",
        )}
      >
        {line}
      </Text>
    </View>
  );
}

/**
 * A session in the Console, as work: its state at the left, its title and when it was last
 * active, and one line showing the open request or the latest summary. Its
 * model, computer and who shares it are in its About. A long press renames, pins, archives
 * and forks it.
 */
export function SessionRow({
  session,
  agent,
  attention,
  at,
  asks,
  depth = 0,
}: {
  session: ChatSession;
  agent?: Actor;
  attention: Attention;
  /** When it was last active. */
  at: number;
  /** The session's open request. */
  asks?: Approval;
  /** How far under the session that started it, in the Console. */
  depth?: number;
}) {
  const organize = useOrganize(session);
  const menu = useSessionMenu(session);
  const state = rowState(attention);
  const title = session.title || "Untitled session";
  const line = rowLine(session, state, asks);
  return (
    <MenuLink
      href={`/session/${session.id}`}
      menu={menu}
      className={cn(
        "flex-row items-center gap-2.5 px-5 py-2.5 active:bg-accent",
        depth === 1 && "pl-10",
        depth > 1 && "pl-14",
      )}
    >
      <View className="w-4 items-center">
        <StateMark state={state} />
      </View>
      <RowBody
        title={agent ? `${agent.name} · ${title}` : title}
        time={at}
        bold={state === "unseen"}
        pinned={organize.pinned}
        line={line}
        tone={
          state === "asks"
            ? "attention"
            : state === "failed"
              ? "destructive"
              : undefined
        }
        harness={session.harness}
      />
    </MenuLink>
  );
}

/**
 * A native session of the project, not in the workspace yet, in the same row, marked as such:
 * it opens to be read, and goes on in the workspace with a first input.
 */
export function NativeRow({ native }: { native: DiscoveredSession }) {
  const title = native.title || "Untitled session";
  return (
    <Link
      href={{
        pathname: "/native/[id]",
        params: {
          id: native.id,
          title,
          harness: native.harness,
          folder: native.workspace,
        },
      }}
      asChild
    >
      <Pressable className="flex-row items-center gap-2.5 px-5 py-2.5 active:bg-accent">
        <View className="w-4 items-center">
          <StateMark state="idle" native />
        </View>
        <RowBody
          title={title}
          time={native.last_activity_at ?? undefined}
          bold={false}
          line={folderName(native.workspace)}
          harness={native.harness}
        />
      </Pressable>
    </Link>
  );
}

/**
 * In About, for those it is shared with: whose it is and how it was shared with them. Its
 * person shares it from its menu.
 */
export function Sharing({ session }: { session: ChatSession }) {
  const { workspace } = useSession();
  const person =
    workspace?.actors.find((a) => a.id === session.owner_id)?.name ??
    "Its person";
  return (
    <Text className="text-[15px]">
      {person} shared it with you to{" "}
      {session.shared === "write" ? "work in" : "read"}.
    </Text>
  );
}

/**
 * In About: the session that started this one, and the sessions this one started to work
 * for it, the latest first; a tap opens one.
 */
export function Delegation({
  session,
  close,
}: {
  session: ChatSession;
  close: () => void;
}) {
  const { workspace, chat } = useSession();
  const router = useRouter();
  const faint = String(useCSSVariable("--color-faint"));
  const actors = workspace?.actors ?? [];
  const parent = delegatedBy(session, chat.sessions);
  const children = delegatedTo(session.id, chat.sessions);
  if (!parent && !children.length) return null;
  const open = (id: string) => {
    close();
    router.push(`/session/${id}`);
  };
  const row = (other: ChatSession) => {
    const state = sessionState(other, chat.approvals);
    return (
      <Pressable
        key={other.id}
        accessibilityRole="button"
        onPress={() => open(other.id)}
        className="flex-row items-center gap-2.5 py-2 active:opacity-70"
      >
        <Lamp kind="agent" tone={state ?? "off"} />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-[15px]">
            {sessionName(other, actors)}
          </Text>
          <Text numberOfLines={1} className="text-xs text-faint">
            {[
              harnessLabels[other.harness] ?? other.harness,
              other.summary || (state && sessionStateLabels[state]),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
        <ChevronRightIcon color={faint} size={16} strokeWidth={1.5} />
      </Pressable>
    );
  };
  return (
    <View className="gap-1">
      {parent ? (
        <>
          <Text className="text-sm text-faint">Started by</Text>
          {row(parent)}
        </>
      ) : null}
      {children.length ? (
        <>
          <Text className="text-sm text-faint">
            Delegated · {children.length}
          </Text>
          {children.map(row)}
        </>
      ) : null}
    </View>
  );
}

/**
 * Stopping the turn the session is working on; the session stays linked. Whoever works in it may,
 * and only while it works. The kernel says why when it cannot, and that reason is kept as it is.
 */
export function useInterrupt(session: ChatSession) {
  const { chat } = useSession();
  const { write } = useAccess(session);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return {
    allowed: write && isWorking(session),
    busy,
    error,
    async interrupt() {
      setBusy(true);
      setError("");
      try {
        await chat.interrupt(session.id);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setBusy(false);
      }
    },
  };
}

/** Interrupt as a button beside a session, with the kernel's reason under it when it fails. */
export function Interrupt({ session }: { session: ChatSession }) {
  const { allowed, busy, error, interrupt } = useInterrupt(session);
  if (!allowed) return null;
  return (
    <View className="items-end gap-1">
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onPress={() => void interrupt()}
      >
        <Text>{busy ? "Interrupting…" : "Interrupt"}</Text>
      </Button>
      {error ? (
        <Text className="max-w-48 text-right text-xs text-destructive">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * One session of an agent with its controls: Interrupt, Take over and Stop, and with
 * `facts` its harness, folder, the joined computer it runs on and who started it. Stop asks first: it ends the link and
 * cancels a turn only this chat started.
 */
export function SessionCard({
  session,
  name,
  facts,
  stop = true,
}: {
  session: ChatSession;
  name: string;
  facts?: boolean;
  /** Stop here too: where the session's own menu has it, it is there alone. */
  stop?: boolean;
}) {
  const { chat, hosts } = useSession();
  const computer = sessionComputer(session, hosts.hosts);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const perform = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const confirmStop = () =>
    askStop(name, () => void perform(() => chat.stop(session.id)));
  const confirmTakeover = () =>
    Alert.alert(`Take over ${name}?`, "Its terminal closes.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Take over",
        onPress: () => void perform(() => chat.takeoverPi(session.id)),
      },
    ]);
  const harness = harnessLabels[session.harness] ?? session.harness;
  const state = sessionState(session, chat.approvals);
  const line = facts
    ? state && sessionStateLabels[state]
    : `${harness} · ${folderName(session.workspace)}`;
  return (
    <View className="gap-2 rounded-lg border border-border bg-card p-3">
      <View className="min-w-0">
        <Text numberOfLines={1} className="text-sm font-medium">
          {session.title || "Untitled session"}
        </Text>
        {line ? (
          <Text numberOfLines={1} className="text-xs text-muted-foreground">
            {line}
          </Text>
        ) : null}
      </View>
      <View className="flex-row flex-wrap items-start justify-end gap-2">
        <Interrupt session={session} />
        {takeable(session) ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onPress={confirmTakeover}
          >
            <Text>Take over</Text>
          </Button>
        ) : null}
        {stop && session.status !== "stopped" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onPress={confirmStop}
          >
            <Text>Stop</Text>
          </Button>
        ) : null}
      </View>
      {facts ? (
        <View>
          <Fact label="Harness">
            <Text className="text-sm">{harness}</Text>
          </Fact>
          <Fact label="Folder">
            <Text className="font-mono text-xs">{session.workspace}</Text>
          </Fact>
          {computer ? (
            <Fact label="Computer">
              <Text className="text-sm">
                {computer.name} · {computer.online ? "online" : "offline"}
              </Text>
            </Fact>
          ) : null}
          <Fact label="Started by">
            <Text className="text-sm">
              {session.created ? "ZeroLux" : "You, then hired"}
            </Text>
          </Fact>
        </View>
      ) : null}
      {session.attention_reason ? (
        <Text className="text-xs text-attention">
          {session.attention_reason}
        </Text>
      ) : null}
      {error ? <Text className="text-xs text-destructive">{error}</Text> : null}
    </View>
  );
}
