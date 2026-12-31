import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Platform, View } from "react-native";
import {
  errorMessage,
  isWorking,
  sessionMenu,
  takeable,
  useReadAloud,
} from "@zerolux/chat";
import type { ChatSession, SessionMenuActions } from "@zerolux/chat";
import type { MenuEntry } from "@zerolux/ui";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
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

/** What the session's person does to it: its menu, and the commands written in its box. */
export function useSessionActs(session: ChatSession) {
  const organize = useOrganize(session);
  const { chat } = useSession();
  const router = useRouter();
  return {
    update: organize.update,
    /** Asks for the name, unless it is said. */
    rename: (title?: string) =>
      title
        ? organize.rename(title)
        : Platform.OS === "ios"
          ? Alert.prompt(
              "Rename session",
              undefined,
              organize.rename,
              "plain-text",
              session.title || "Untitled session",
            )
          : router.push({
              pathname: "/session/[id]",
              params: { id: session.id, about: "1" },
            }),
    fork: () =>
      void chat.forkSession(session.id).then(
        ({ session: forked }) => router.push(`/session/${forked.id}`),
        (e: unknown) => Alert.alert("Not forked", errorMessage(e)),
      ),
  };
}

/**
 * The session's one menu, as its screen's "…" and a long press on its row offer it. Renaming
 * asks on iOS; Android has no prompt, and its About, where the title is, opens instead.
 */
export function useSessionMenu(
  session: ChatSession,
  more: Pick<SessionMenuActions, "open" | "ask" | "continueThere"> = {},
) {
  const acts = useSessionActs(session);
  const access = useAccess(session);
  const density = useDensity();
  const readAloud = useReadAloud({ sessionId: session.id, own: access.mine });
  return sessionMenu(session, access, {
    ...more,
    rename: () => acts.rename(),
    update: acts.update,
    fork: acts.fork,
    density,
    setDensity,
    readAloud,
  }) as MenuEntry[];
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
    <Text className="text-[15.5px]">
      {person} shared it with you to{" "}
      {session.shared === "write" ? "work in" : "read"}.
    </Text>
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

/** A session open in a terminal of its own: why it waits, and taking it from there. */
export function TakeOver({ session }: { session: ChatSession }) {
  const { chat } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!takeable(session) && !session.attention_reason) return null;
  const take = () => {
    setBusy(true);
    setError("");
    chat
      .takeoverPi(session.id)
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  return (
    <View className="gap-2.5">
      {session.attention_reason ? (
        <Text className="text-[14.5px] text-attention">
          {session.attention_reason}
        </Text>
      ) : null}
      {takeable(session) ? (
        <Button
          variant="outline"
          disabled={busy}
          onPress={() =>
            Alert.alert("Take it over?", "Its terminal closes.", [
              { text: "Cancel", style: "cancel" },
              { text: "Take over", onPress: take },
            ])
          }
        >
          <Text>Take over</Text>
        </Button>
      ) : null}
      {error ? (
        <Text className="text-[14.5px] text-destructive">{error}</Text>
      ) : null}
    </View>
  );
}
