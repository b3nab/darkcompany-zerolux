import { expect, test } from "bun:test";
import { act, memo } from "react";
import type { Chat, ChatSession } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const { SessionOutput, useLiveSessions, useSpokenSessions, useWorkspaceChat } =
  await import("@zerolux/chat");

const session = (id: string, created_at: number, output_at: number) =>
  ({
    id,
    created_at,
    output_at,
    activity: "working",
    status: "connected",
    summary: id,
  }) as ChatSession;

test("what is put in order hears who spoke last, not each word; what looks among the words hears them while it does", async () => {
  let drawn = 0;
  let order: string[] = [];
  let words: (string | null | undefined)[] = [];
  const Ordered = memo(function Ordered({ chat }: { chat: Chat }) {
    drawn++;
    order = useSpokenSessions(chat.sessions)
      .sort(
        (a, b) => b.output_at! - a.output_at! || b.created_at - a.created_at,
      )
      .map((s) => s.id);
    return null;
  });
  const Words = memo(function Words({ chat, on }: { chat: Chat; on: boolean }) {
    words = useLiveSessions(chat.sessions, on).map((s) => s.summary);
    return null;
  });
  function View({ sessions, on }: { sessions: ChatSession[]; on: boolean }) {
    const { workspace, output } = useWorkspaceChat({
      sessions,
      outputs: {},
    } as unknown as Chat);
    return (
      <SessionOutput value={output}>
        <Ordered chat={workspace} />
        <Words chat={workspace} on={on} />
      </SessionOutput>
    );
  }
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  const a = session("a", 1, 100);
  const b = session("b", 2, 99);
  const show = (sessions: ChatSession[], on = false) =>
    act(async () => root.render(<View sessions={sessions} on={on} />));
  await show([a, b]);
  expect(order).toEqual(["a", "b"]);
  const before = drawn;
  await show([{ ...a, output_at: 105, summary: "more" }, b]);
  expect({ order, drawn, words }).toEqual({
    order: ["a", "b"],
    drawn: before,
    words: ["a", "b"],
  });
  // At the same time as the first, the one made later is first.
  const spoke = [
    { ...a, output_at: 105, summary: "more" },
    { ...b, output_at: 105, summary: "last" },
  ];
  await show(spoke);
  expect(order).toEqual(["b", "a"]);
  await show(spoke, true);
  expect(words).toEqual(["more", "last"]);
  await show([spoke[0]!, { ...spoke[1]!, summary: "still" }], true);
  expect(words).toEqual(["more", "still"]);
  await act(async () => root.unmount());
});
