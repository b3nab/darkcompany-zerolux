import { bindCredential, clearCredential } from "./credentials";
import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { setKernelFetch } from "./client";
import { changeHome, homeNotice, keepHomesIn, mergeHomes } from "./home";
import type { Home, HomeItem, KeptHome } from "./home";

const item = (id: string, more: Partial<HomeItem> = {}): HomeItem => ({
  id,
  kind: id,
  size: "m",
  ...more,
});
const ids = (items?: HomeItem[] | null) => items?.map((one) => one.id);

test("two changes made apart keep both: what each wrote, put and moved", () => {
  const before = [item("you"), item("note"), item("mail"), item("team")];
  // Here the note was written and a chat put on; there the order changed and mail was taken off.
  const mine = [
    item("you"),
    item("note", { text: "Call Marta" }),
    item("chat"),
    item("mail"),
    item("team"),
  ];
  const theirs = [item("team"), item("you"), item("note", { size: "s" })];
  const both = mergeHomes(before, mine, theirs);
  expect(ids(both)).toEqual(["team", "you", "note", "chat"]);
  expect(both.find((one) => one.id === "note")?.text).toBe("Call Marta");
  expect(both.find((one) => one.id === "note")?.size).toBe("s");
  // Taken off there, but written in here since: the words stay.
  expect(
    ids(mergeHomes([item("note")], [item("note", { text: "Buy milk" })], [])),
  ).toEqual(["note"]);
  // Moved here: that order holds, with what the other put on.
  expect(
    ids(
      mergeHomes(
        [item("a"), item("b")],
        [item("b"), item("a")],
        [item("a"), item("c"), item("b")],
      ),
    ),
  ).toEqual(["b", "a", "c"]);
});

test("a field's position in JSON is not an edit that can undo a removal", () => {
  const before = item("chat", { of: "id" });
  const read = { id: "chat", kind: "chat", of: "id", size: "m" } as const;
  expect(mergeHomes([before], [], [read])).toEqual([]);
});

/** A kernel's home, as its route answers. */
function kernel() {
  const state = {
    home: { revision: 0, items: null } as Home,
    away: false,
    puts: 0,
    ack: undefined as Promise<void> | undefined,
  };
  setKernelFetch((async (_: string, init?: RequestInit) => {
    if (state.away) throw new TypeError("no route");
    if (init?.method === "PUT") {
      const next = JSON.parse(String(init.body)) as Home;
      state.puts++;
      if (next.revision !== state.home.revision)
        return new Response("{}", { status: 409 });
      state.home = { revision: next.revision + 1, items: next.items };
      await state.ack;
    }
    return Response.json(state.home);
  }) as typeof fetch);
  return state;
}
let kept: Record<string, KeptHome> = {};
const store = (all: Record<string, KeptHome>) => (kept = structuredClone(all));
beforeEach(() => {
  jest.useFakeTimers();
  keepHomesIn({}, store);
});
afterEach(() => {
  jest.useRealTimers();
  setKernelFetch(undefined);
});
/** After a change went, and what follows it. */
async function settled(ms = 300) {
  jest.advanceTimersByTime(ms);
  for (let i = 0; i < 50; i++) await Promise.resolve();
}
const first = [item("you"), item("working")];

test("a change reaches the kernel, and another device's is read when told", async () => {
  const at = "http://one.test";
  const state = kernel();
  changeHome(first, (items) => [...items, item("note")], at);
  await settled();
  expect(ids(state.home.items)).toEqual(["you", "working", "note"]);
  // Its own change, told back, is not read again; another's is.
  state.home = { revision: 2, items: [item("mail")] };
  homeNotice(at, 1);
  await settled();
  expect(ids(kept[at]!.items)).toEqual(["you", "working", "note"]);
  homeNotice(at, 2);
  await settled();
  expect(ids(kept[at]!.items)).toEqual(["mail"]);
});

test("what is written with the kernel out of reach is kept, and joins what changed meanwhile", async () => {
  const at = "http://two.test";
  const state = kernel();
  state.home = { revision: 4, items: [item("you"), item("note")] };
  keepHomesIn({ [at]: { read: state.home, items: state.home.items } }, store);
  state.away = true;
  changeHome(
    first,
    (items) =>
      items.map((one) => (one.id === "note" ? { ...one, text: "Milk" } : one)),
    at,
  );
  await settled();
  expect(kept[at]!.items![1]!.text).toBe("Milk");
  // Back in reach, after another device put something on.
  state.home = {
    revision: 5,
    items: [item("you"), item("note"), item("mail")],
  };
  state.away = false;
  homeNotice(at);
  await settled();
  expect(ids(state.home.items)).toEqual(["you", "note", "mail"]);
  expect(state.home.items![1]!.text).toBe("Milk");
  expect(state.home.revision).toBe(6);
});

test("a pin before the first read leaves a customized home intact", async () => {
  const at = "http://pin.test";
  const state = kernel();
  const other = { ...item("plugin"), settings: { palette: 3 } };
  state.home = { revision: 3, items: [other] };
  changeHome(first, (items) => [...items, item("session")], at);
  await settled();
  expect(state.home.items).toEqual([other, item("session")]);
});

test("an edit before local storage opens joins unsaved work and preserves unknown homes", async () => {
  const at = "http://early.test";
  const state = kernel();
  const note = item("note", { text: "Idea" });
  const unknown = { version: 3, widgets: ["other"] };
  state.home = { revision: 1, items: [item("note")] };
  changeHome(first, (items) => [...items, item("chat")], at);
  keepHomesIn({ [at]: { read: state.home, items: [note] }, unknown }, store);
  expect(kept[at]?.items).toEqual([note, item("chat")]);
  await settled();
  expect(state.home.items).toEqual([note, item("chat")]);
  expect<unknown>(kept.unknown).toEqual(unknown);
});

test("an incomplete saved record cannot clear a home", async () => {
  const at = "http://partial.test";
  const state = kernel();
  state.home = { revision: 3, items: [item("mail")] };
  keepHomesIn({ [at]: { read: state.home } }, store);
  homeNotice(at);
  await settled();
  expect(state.puts).toBe(0);
  expect(kept[at]?.items).toEqual([item("mail")]);
});

test("a conflict keeps another client's text and extra fields while resizing", async () => {
  const at = "http://conflict.test";
  const state = kernel();
  const read = { revision: 2, items: [item("note")] };
  keepHomesIn({ [at]: { read, items: read.items } }, store);
  const written = {
    ...item("note", { text: "Idea" }),
    style: { color: "red" },
  };
  state.home = { revision: 3, items: [written] };
  changeHome(first, () => [item("note", { size: "s" })], at);
  await settled();
  expect(state.puts).toBe(2);
  expect(state.home).toEqual({
    revision: 4,
    items: [{ ...written, size: "s" }],
  });
});

test("restoring drafts after a fast read still sends the unsaved changes", async () => {
  const at = "http://late.test";
  const state = kernel();
  const read = { revision: 2, items: [item("note")] };
  state.home = { revision: 3, items: [...read.items, item("mail")] };
  keepHomesIn({ [at]: { read, items: read.items } }, store);
  homeNotice(at);
  await settled();
  const edited = item("note", { text: "Idea" });
  keepHomesIn({ [at]: { read, items: [edited] } }, store);
  await settled();
  expect(state.home.items).toEqual([edited, item("mail")]);
  expect(kept[at]?.read).toEqual(state.home);
});

test("undoing an edit while a save loses its reply survives the next read", async () => {
  const at = "http://undo.test";
  const state = kernel();
  state.home = { revision: 2, items: first };
  keepHomesIn({ [at]: { read: state.home, items: first } }, store);
  const ack = Promise.withResolvers<void>();
  state.ack = ack.promise;
  changeHome(first, () => [item("you")], at);
  await settled();
  expect(state.puts).toBe(1);
  changeHome(first, () => first, at);
  state.ack = undefined;
  ack.reject(new TypeError());
  await settled();
  homeNotice(at);
  await settled();
  expect(state.home.items).toEqual(first);
  expect(kept[at]?.items).toEqual(first);
  expect(state.puts).toBe(2);
});

test("an offline first edit still uses the original defaults after restart", async () => {
  const at = "http://before.test";
  const state = kernel();
  state.away = true;
  changeHome(first, (items) => [...items, item("note")], at);
  await settled();
  const after = "http://restart.test";
  keepHomesIn({ [after]: kept[at] }, store);
  state.away = false;
  state.home = { revision: 2, items: [item("calendar")] };
  homeNotice(after);
  await settled();
  expect(state.home.items).toEqual([item("calendar"), item("note")]);
  expect(state.puts).toBe(1);
});

test("a kernel that keeps no homes leaves it on this device", async () => {
  const at = "http://old.test";
  setKernelFetch(
    (async () =>
      new Response("{}", { status: 404 })) as unknown as typeof fetch,
  );
  changeHome(first, () => [item("team")], at);
  await settled();
  expect(ids(kept[at]!.items)).toEqual(["team"]);
});

test("a delayed write waits for its own account on a shared device", async () => {
  const at = "http://shared.test/w/work";
  const state = kernel();
  const signIn = (id: string) => {
    bindCredential(at, null).account = id;
  };
  signIn("one");
  changeHome(first, () => [item("private")], at);
  signIn("two");
  await settled();
  expect(state.puts).toBe(0);
  changeHome(first, (items) => [...items, item("mine")], at);
  await settled();
  expect(ids(state.home.items)).toEqual(["you", "working", "mine"]);
  state.home = { revision: 0, items: null };
  signIn("one");
  homeNotice(at);
  await settled();
  expect(ids(state.home.items)).toEqual(["private"]);
  clearCredential(at);
});
