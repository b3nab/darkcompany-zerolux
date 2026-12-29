import { expect, test } from "bun:test";
import {
  dueUnrecorded,
  noteUnrecorded,
  UNRECORDED_AFTER,
  unseenInputs,
} from "./inputs";
import type { SentInput } from "./inputs";
import type { SessionBlock } from "./session-events";

const sent = (
  id: string,
  text: string,
  after: number,
  status: SentInput["status"] = "sent",
): SentInput => ({
  id,
  session_id: "s1",
  text,
  images: [],
  mode: "steer",
  after,
  status,
});
const input = (
  at: number,
  text: string,
): Extract<SessionBlock, { kind: "input" }> => ({
  key: `${at}:0`,
  time: null,
  kind: "input",
  text,
  chat: null,
  at,
});

test("a sent input shows until the record has it after where it was sent", () => {
  const inputs = [sent("a", "go on", 100)];
  expect(unseenInputs(inputs, "s1", [input(40, "go on")], [])).toEqual(inputs);
  expect(
    unseenInputs(
      inputs,
      "s1",
      [input(40, "go on"), input(120, "go  on\n")],
      [],
    ),
  ).toEqual([]);
});

test("the same words sent twice need two inputs in the record", () => {
  const inputs = [sent("a", "again", 0), sent("b", "again", 0)];
  expect(
    unseenInputs(inputs, "s1", [input(10, "again")], []).map((i) => i.id),
  ).toEqual(["b"]);
});

test("the same local row survives an empty queue between delivery and persistence", () => {
  const inputs = [sent("a", "after this", 0)];
  expect(
    unseenInputs(
      inputs,
      "s1",
      [],
      [{ id: "q1", text: "after this", changeable: false }],
    ),
  ).toEqual([{ ...inputs[0]!, status: "queued" }]);
  expect(unseenInputs(inputs, "s1", [], [])).toEqual(inputs);
  expect(
    unseenInputs(inputs, "s1", [input(10, "after this")], []),
  ).toHaveLength(0);
});

test("an input that went through the queue is let go once it left every queue, wherever its record is", () => {
  const queued = { ...sent("a", "from the queue", 100), queueId: "q1" };
  const direct = sent("b", "written at rest", 100);
  const waits = [
    {
      id: "q1",
      text: "from the queue",
      images: [],
      created_at: 0,
      author_id: "me",
    },
  ];
  const shown = (waiting: typeof waits, handing?: string[], from?: number) =>
    unseenInputs([queued, direct], "s1", [], [], from, waiting, handing).map(
      (i) => [i.id, i.status],
    );
  // Waiting its turn, then being handed to the harness: still shown.
  expect(shown(waits, [])).toEqual([
    ["a", "queued"],
    ["b", "sent"],
  ]);
  expect(shown([], ["q1"])).toEqual([
    ["a", "sent"],
    ["b", "sent"],
  ]);
  // Out of every queue: the session has it. Its record may be far above what is shown, as
  // hours later: it is not shown again at the end.
  expect(shown([], [])).toEqual([["b", "sent"]]);
  expect(shown([], [], 5000)).toEqual([]);
  // A view that saw it in a queue shows it until its record is read: never a moment with
  // neither the input nor its record. Recorded, the view lets it go for good.
  const here = new Set<string>();
  const view = (
    waiting: typeof waits,
    handing: string[],
    blocks: SessionBlock[] = [],
  ) =>
    unseenInputs([queued], "s1", blocks, [], 0, waiting, handing, here).map(
      (i) => i.status,
    );
  expect(view(waits, [])).toEqual(["queued"]);
  expect(view([], ["q1"])).toEqual(["sent"]);
  expect(view([], [])).toEqual(["sent"]);
  expect(view([], [], [input(150, "from the queue")])).toEqual([]);
  expect(view([], [])).toEqual([]);
  // A view opened after it left every queue never saw it there: nothing at the end.
  expect(unseenInputs([queued], "s1", [], [], 5000, [], [], new Set())).toEqual(
    [],
  );
  // Until the kernel said what it is handing over, nothing is concluded.
  expect(shown([], undefined, 5000)).toEqual([["a", "sent"]]);
  // A failed one stays, to send again or let go.
  expect(
    unseenInputs([{ ...queued, status: "failed" }], "s1", [], [], 5000, [], []),
  ).toHaveLength(1);
});

test("an input the kernel keeps while it hands it over is shown from its sending until its record is read, and where the kernel says", () => {
  const here = new Set<string>();
  const waits = (id: string) => [
    { id, text: "into this turn", images: [], created_at: 0, author_id: "me" },
  ];
  const view = (
    row: SentInput,
    waiting: ReturnType<typeof waits> = [],
    handing: string[] | undefined = [],
    blocks: SessionBlock[] = [],
  ) =>
    unseenInputs([row], "s1", blocks, [], 0, waiting, handing, here).map(
      (i) => i.status,
    );
  // On its way from this view, then handed over and kept under the kernel's id.
  const sending = sent("a", "into this turn", 100, "sending");
  const kept = { ...sending, status: "sent" as const, queueId: "k1" };
  expect(view(sending)).toEqual(["sending"]);
  // Taken at once, it is in no queue before the queue is even read: still shown here.
  expect(view(kept, [], [])).toEqual(["sent"]);
  // Held by the harness, the kernel still has it; lost by it, it waits in the queue again.
  expect(view(kept, [], ["k1"])).toEqual(["sent"]);
  expect(view(kept, waits("k1"), [])).toEqual(["queued"]);
  // Its record read, it is let go for good.
  expect(view(kept, [], [], [input(150, "into this turn")])).toEqual([]);
  expect(view(kept, [], [])).toEqual([]);
  // A view that never saw it sent shows nothing at the end once the session has it.
  expect(unseenInputs([kept], "s1", [], [], 5000, [], [], new Set())).toEqual(
    [],
  );
});

test("a record that names the kernel's inputs accounts for them, whatever their words became", () => {
  const here = new Set<string>();
  // A prompt template: the record has what it expands to, and says which input it was.
  const typed = { ...sent("a", "/hello there", 100), queueId: "k1" };
  const expanded: SessionBlock = {
    ...input(150, "Say hello to there in one word."),
    kept: ["k1"],
  };
  const view = (rows: SentInput[], blocks: SessionBlock[]) =>
    unseenInputs(rows, "s1", blocks, [], 0, [], [], here).map((i) => i.id);
  here.add("a");
  expect(view([typed], [])).toEqual(["a"]);
  expect(view([typed], [expanded])).toEqual([]);
  // Two inputs that went as one message are both named by it; one with the same words
  // that the record does not name is another input, still on its way.
  const first = { ...sent("b", "one", 200), queueId: "k2" };
  const second = { ...sent("c", "two", 200), queueId: "k3" };
  const other = { ...sent("d", "one two", 200), queueId: "k4" };
  for (const id of ["b", "c", "d"]) here.add(id);
  const joined: SessionBlock = {
    ...input(250, "one\n\ntwo"),
    kept: ["k2", "k3"],
  };
  expect(view([first, second, other], [joined])).toEqual(["d"]);
  // A record that names an input not written here, as one from another device, is still
  // matched by its words to the one written here that the kernel has not named yet.
  const unnamed = sent("e", "same words", 300);
  here.add("e");
  const elsewhere: SessionBlock = {
    ...input(350, "same words"),
    kept: ["k9"],
  };
  expect(view([unnamed], [elsewhere])).toEqual([]);
});

test("an input sent on from ZeroLux's queue still waits while the harness holds it for the next step", () => {
  const inputs = [
    { ...sent("a", "first", 5), queueId: "1" },
    { ...sent("b", "second", 5), queueId: "2" },
  ];
  const held = (text: string) => [{ id: "n1", text, changeable: false }];
  const states = (queue: ReturnType<typeof held>, waiting = [] as never[]) =>
    unseenInputs(inputs, "s1", [], queue, undefined, waiting).map(
      (i) => i.status,
    );
  // Sent into the turn alone, or joined with the one that left the queue with it.
  expect(states(held("first"))).toEqual(["queued", "sent"]);
  expect(states(held("first\n\nsecond"))).toEqual(["queued", "queued"]);
  // Handed over and in no queue: sent, until the record has it.
  expect(states([])).toEqual(["sent", "sent"]);
  expect(
    unseenInputs(inputs, "s1", [input(10, "first\n\nsecond")], held("other")),
  ).toEqual([]);
});

test("one joined native message acknowledges exactly its queued inputs", () => {
  const inputs = [
    { ...sent("a", "first", 5), queueId: "1" },
    { ...sent("b", "second", 5), queueId: "2" },
    sent("c", "first", 11),
  ];
  expect(
    unseenInputs(inputs, "s1", [input(10, "first\n\nsecond")], []).map(
      (i) => i.id,
    ),
  ).toEqual(["c"]);
});

test("a failed input stays until the record shows it arrived after all", () => {
  const failed = { ...sent("a", "go on", 0, "failed"), lost: true };
  const elsewhere = { ...sent("b", "hi", 0), session_id: "s2" };
  expect(unseenInputs([failed, elsewhere], "s1", [], [])).toEqual([failed]);
  // The harness took it after reporting it lost: the session went on with it.
  expect(
    unseenInputs([failed, elsewhere], "s1", [input(10, "go on")], []),
  ).toEqual([]);
  // Written again after the failure: the record's one answers the new input, not the failed.
  const again = sent("c", "go on", 5);
  expect(unseenInputs([failed, again], "s1", [input(10, "go on")], [])).toEqual(
    [failed],
  );
});

test("a failed input is let go only when its kernel may have it and the record has it after it", () => {
  // Refused by its kernel: an older input with the same words is not it.
  const refused = sent("a", "go on", 6, "failed");
  expect(unseenInputs([refused], "s1", [input(10, "go on")], [])).toEqual([
    refused,
  ]);
  // Written while where its record ended was not known, then lost on its way: the record's
  // input may be older, from yesterday.
  const unplaced = {
    ...sent("b", "continue", 0, "failed"),
    lost: true,
    unplaced: true,
  };
  expect(unseenInputs([unplaced], "s1", [input(12, "continue")], [])).toEqual([
    unplaced,
  ]);
  // Lost on its way after a known place: the record's input after it is it.
  const lost = { ...sent("c", "continue", 5, "failed"), lost: true };
  expect(unseenInputs([lost], "s1", [input(12, "continue")], [])).toEqual([]);
});

test("read from its end again, a record's work shown starts after older inputs", () => {
  const inputs = [sent("a", "go on", 100), sent("b", "then this", 900)];
  // The view reopened at the record's last page, from 800: "go on" is above it.
  expect(
    unseenInputs(inputs, "s1", [], [], 800).map((input) => input.id),
  ).toEqual(["b"]);
  // A failed one still shows, wherever it was sent.
  expect(
    unseenInputs([sent("c", "go on", 100, "failed")], "s1", [], [], 800),
  ).toHaveLength(1);
});

test("a pictured record replaces exactly its optimistic bubble, including image-only inputs", () => {
  const a = {
    ...sent("a", "", 4),
    images: [{ media_type: "image/png", data: "AQ==" }],
  };
  const b = { ...a, id: "b", text: "fixture" };
  const page = [input(5, "unrelated")];
  expect(unseenInputs([a, b], "s1", page, [])).toHaveLength(2);
  expect(
    unseenInputs(
      [a, b],
      "s1",
      [...page, { ...input(6, "fixture"), images: 1 } as SessionBlock],
      [],
    ).map((i) => i.id),
  ).toEqual([a.id]);
  expect(
    unseenInputs(
      [a, b],
      "s1",
      [
        ...page,
        { ...input(6, "fixture"), images: 1 } as SessionBlock,
        { ...input(7, ""), images: 1 } as SessionBlock,
      ],
      [],
    ),
  ).toHaveLength(0);
});
test("images alone answer to the first input after them", () => {
  const inputs = [sent("a", "", 50)];
  expect(
    unseenInputs(inputs, "s1", [input(20, ""), input(60, "")], []),
  ).toEqual([]);
});

test("an input handed to a session at rest and never recorded is due after a while, not while it works or waits in a queue", () => {
  const since = new Map<string, number>();
  const a = sent("a", "go on", 0);
  const b = { ...sent("b", "later", 0), status: "queued" as const };
  // Seen sent while its session works: it is being worked on.
  noteUnrecorded(since, [a, b], false, 1000);
  expect(dueUnrecorded(since, 1000 + UNRECORDED_AFTER)).toEqual([]);
  // At rest: only the one in no queue counts, from when it was first seen so.
  noteUnrecorded(since, [a, b], true, 2000);
  noteUnrecorded(since, [a, b], true, 9000);
  expect(dueUnrecorded(since, 2000 + UNRECORDED_AFTER - 1)).toEqual([]);
  expect(dueUnrecorded(since, 2000 + UNRECORDED_AFTER)).toEqual(["a"]);
  expect(dueUnrecorded(since, 2000 + UNRECORDED_AFTER)).toEqual([]);
  // Recorded meanwhile, or its session at work again, it is no longer counted.
  noteUnrecorded(since, [a, b], true, 50_000);
  noteUnrecorded(since, [b], true, 51_000);
  expect(dueUnrecorded(since, 90_000)).toEqual([]);
  noteUnrecorded(since, [a, b], true, 100_000);
  noteUnrecorded(since, [a, b], false, 101_000);
  expect(dueUnrecorded(since, 200_000)).toEqual([]);
});

test("an input the kernel keeps is waited on only once the kernel keeps it no longer", () => {
  const since = new Map<string, number>();
  const kept = { ...sent("a", "go on", 0), queueId: "k1" };
  // Until the kernel said what it is handing over, and while it has it: not waited on.
  noteUnrecorded(since, [kept], true, 1000);
  noteUnrecorded(since, [kept], true, 2000, ["k1"]);
  expect(dueUnrecorded(since, 1000 + UNRECORDED_AFTER)).toEqual([]);
  // Out of every queue, at rest and still not in the record: due after a while.
  noteUnrecorded(since, [kept], true, 50_000, []);
  expect(dueUnrecorded(since, 50_000 + UNRECORDED_AFTER - 1)).toEqual([]);
  expect(dueUnrecorded(since, 50_000 + UNRECORDED_AFTER)).toEqual(["a"]);
});

test("a command written to a session goes once it shows as it runs, or as its record has it", () => {
  const inputs = [sent("a", "!bun  test", 100)];
  const tool = (at: number, command: string): SessionBlock => ({
    key: `${at}:0`,
    time: null,
    kind: "tool",
    id: `own:${at}`,
    name: "Bash",
    input: { command },
    result: { output: "", error: false, time: null, at },
  });
  const view = (blocks: SessionBlock[], running: string[] = []) =>
    unseenInputs(
      inputs,
      "s1",
      blocks,
      [],
      undefined,
      [],
      undefined,
      undefined,
      running,
    );
  // The same one run before it was written is another.
  expect(view([tool(40, "bun test")])).toEqual(inputs);
  expect(view([tool(140, "bun lint")])).toEqual(inputs);
  expect(view([tool(140, "bun test")])).toEqual([]);
  expect(view([], ["bun test"])).toEqual([]);
});
