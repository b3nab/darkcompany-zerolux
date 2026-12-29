import { expect, test } from "bun:test";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Places, Ways, type TreeEntry } from "./branches.ts";
import { inputEditor } from "./edit-input.ts";

const asked = (id: string, parentId: string | null): TreeEntry => ({
  id,
  parentId,
  type: "message",
  message: { role: "user" },
});
const said = (id: string, parentId: string | null): TreeEntry => ({
  id,
  parentId,
  type: "message",
  message: { role: "assistant" },
});
/** One of pi's or ZeroLux's own notes: no input and no answer. */
const noted = (id: string, parentId: string | null): TreeEntry => ({
  id,
  parentId,
  type: "custom",
  customType: "zerolux-leaf",
});

/** An input answered, corrected, and answered again. */
const corrected = [
  asked("u1", null),
  said("a1", "u1"),
  asked("u2", "a1"),
  said("a2", "u2"),
  noted("edit", "a1"),
  asked("u3", "edit"),
  said("a3", "u3"),
];

test("a corrected input has its ways, and pi stands at the end of the one it goes to", () => {
  const there = new Ways(corrected, "a3");
  expect(there.branches()).toEqual([{ input: "u3", now: 2, of: 2 }]);
  expect(there.target("u3", 1)).toBe("a2");
  expect(there.target("u3", 3)).toBeUndefined();
  expect(there.target("u1", 1)).toBe("a3");
  // Gone to the first, with where it stands noted there: the same ways, the other taken.
  const back = new Ways([...corrected, noted("stand", "a2")], "stand");
  expect(back.branches()).toEqual([{ input: "u2", now: 1, of: 2 }]);
  expect(back.target("u2", 2)).toBe("a3");
  // What was written there since is where it stands the next time.
  const on = [
    ...corrected,
    noted("stand", "a2"),
    asked("u4", "stand"),
    said("a4", "u4"),
    noted("away", "a3"),
  ];
  expect(new Ways(on, "away").target("u3", 1)).toBe("a4");
});

test("the instructions pi writes anew where a way begins are on the way to its input", () => {
  const told = (id: string, parentId: string | null): TreeEntry => ({
    id,
    parentId,
    type: "message",
    message: { role: "system" },
  });
  const anew = [
    told("s1", null),
    asked("u1", "s1"),
    said("a1", "u1"),
    noted("edit", "s1"),
    told("s2", "edit"),
    asked("u2", "s2"),
    said("a2", "u2"),
  ];
  const ways = new Ways(anew, "a2");
  expect(ways.branches()).toEqual([{ input: "u2", now: 2, of: 2 }]);
  expect(ways.target("u2", 1)).toBe("a1");
});

test("an input corrected again has all its ways in the order written", () => {
  const twice = [
    ...corrected,
    noted("edit2", "edit"),
    asked("u4", "edit2"),
    said("a4", "u4"),
  ];
  const ways = new Ways(twice, "a4");
  expect(ways.branches()).toEqual([{ input: "u4", now: 3, of: 3 }]);
  expect([1, 2, 3].map((to) => ways.target("u4", to))).toEqual([
    "a2",
    "a3",
    "a4",
  ]);
});

test("a way taken inside another is its own, and each is gone back to where pi last stood on it", () => {
  const inner = [
    ...corrected,
    noted("stand", "a2"),
    asked("u5", "stand"),
    said("a5", "u5"),
    noted("edit3", "stand"),
    asked("u6", "edit3"),
    said("a6", "u6"),
  ];
  const ways = new Ways(inner, "a6");
  expect(ways.branches()).toEqual([
    { input: "u2", now: 1, of: 2 },
    { input: "u6", now: 2, of: 2 },
  ]);
  expect(ways.target("u6", 1)).toBe("a5");
  expect(ways.target("u2", 2)).toBe("a3");
  // From the other way, the first is entered where it was left: on its inner second way.
  const away = new Ways([...inner, noted("away", "a3")], "away");
  expect(away.branches()).toEqual([{ input: "u3", now: 2, of: 2 }]);
  expect(away.target("u3", 1)).toBe("a6");
});

test("the first input corrected begins another tree, and is a way all the same", () => {
  const first = [
    asked("u1", null),
    said("a1", "u1"),
    noted("again", null),
    asked("u2", "again"),
    said("a2", "u2"),
  ];
  const ways = new Ways(first, "a2");
  expect(ways.branches()).toEqual([{ input: "u2", now: 2, of: 2 }]);
  expect(ways.target("u2", 1)).toBe("a1");
});

test("a way pi cannot stand at the end of is not offered, and what begins with an answer is no way of an input", () => {
  // The first way ends on its input, never answered: pi would go before it instead.
  const unanswered = [
    asked("u1", null),
    said("a1", "u1"),
    asked("u2", "a1"),
    noted("edit", "a1"),
    asked("u3", "edit"),
    said("a3", "u3"),
  ];
  expect(new Ways(unanswered, "a3").branches()).toEqual([]);
  // An answer given again beside the first is no input's way.
  const again = [asked("u1", null), said("a1", "u1"), said("a1b", "u1")];
  expect(new Ways(again, "a1b").branches()).toEqual([]);
  // A message given to it is an input as its person's words are; one carried on is not.
  const given: TreeEntry[] = [
    asked("u1", null),
    said("a1", "u1"),
    { id: "m1", parentId: "a1", type: "custom_message", customType: "chat" },
    said("a2", "m1"),
    {
      id: "carried",
      parentId: "a1",
      type: "custom_message",
      customType: "zerolux-carried-on",
    },
    asked("u2", "carried"),
    said("a3", "u2"),
  ];
  expect(new Ways(given, "a3").branches()).toEqual([
    { input: "u2", now: 2, of: 2 },
  ]);
  // Nothing written, or pi standing before everything: no ways.
  expect(new Ways([], null).branches()).toEqual([]);
  expect(new Ways(corrected, null).branches()).toEqual([]);
});

test("an entry's place is where its line starts in pi's file, read as the file grows", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pi-places-"));
  try {
    const file = join(folder, "session.jsonl");
    const header = `${JSON.stringify({ type: "session", id: "the-session" })}\n`;
    const line = (id: string) =>
      `${JSON.stringify({ type: "message", id, text: "è" })}\n`;
    await writeFile(file, header + line("one") + line("two"));
    const places = new Places();
    const first = Buffer.byteLength(header);
    const second = first + Buffer.byteLength(line("one"));
    expect([...(await places.of(file))]).toEqual([
      ["one", first],
      ["two", second],
    ]);
    // A line still being written is no entry yet.
    const third = second + Buffer.byteLength(line("two"));
    await appendFile(file, line("three").slice(0, 10));
    expect((await places.of(file)).has("three")).toBe(false);
    await appendFile(file, line("three").slice(10));
    expect((await places.of(file)).get("three")).toBe(third);
    // Another file is read from its start.
    const other = join(folder, "other.jsonl");
    await writeFile(other, header + line("alone"));
    expect([...(await places.of(other))]).toEqual([["alone", first]]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("pi moved in its tree from its own terminal: its record says where it stands, once", () => {
  const entries = [...corrected];
  let leaf = "a3";
  const written: string[] = [];
  const pi = {
    // As pi appends an extension's entry: under where it stands, which it then stands on.
    appendEntry(type: string) {
      const id = `note-${written.push(type)}`;
      entries.push(noted(id, leaf));
      leaf = id;
    },
  } as unknown as Parameters<typeof inputEditor>[0];
  const ctx = {
    sessionManager: { getEntries: () => entries, getLeafId: () => leaf },
  } as unknown as Parameters<ReturnType<typeof inputEditor>["moved"]>[0];
  const { moved } = inputEditor(pi);
  // Where its record ends is where it stands: nothing to say.
  moved(ctx);
  expect(written).toEqual([]);
  // Gone to the end of the first way, pi wrote nothing: the note under it is its record's word.
  leaf = "a2";
  moved(ctx);
  expect(written).toEqual(["zerolux-leaf"]);
  expect(entries.at(-1)).toMatchObject({ parentId: "a2" });
  expect(new Ways(entries, leaf).branches()).toEqual([
    { input: "u2", now: 1, of: 2 },
  ]);
  moved(ctx);
  expect(written).toHaveLength(1);
});
