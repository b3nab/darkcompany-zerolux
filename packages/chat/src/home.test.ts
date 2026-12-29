import { afterEach, beforeEach, expect, test } from "bun:test";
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

/** A kernel's home, as its route answers. */
function kernel() {
  const state = {
    home: { revision: 0, items: null } as Home,
    away: false,
    puts: 0,
  };
  setKernelFetch((async (_: string, init?: RequestInit) => {
    if (state.away) throw new TypeError("no route");
    if (init?.method === "PUT") {
      const next = JSON.parse(String(init.body)) as Home;
      state.puts++;
      if (next.revision !== state.home.revision)
        return new Response("{}", { status: 409 });
      state.home = { revision: next.revision + 1, items: next.items };
    }
    return Response.json(state.home);
  }) as typeof fetch);
  return state;
}
let kept: Record<string, KeptHome> = {};
beforeEach(() => keepHomesIn({}, (all) => (kept = structuredClone(all))));
afterEach(() => setKernelFetch(undefined));
/** After a change went, and what follows it. */
const settled = () => Bun.sleep(300);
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
  keepHomesIn(
    { [at]: { read: state.home, items: state.home.items } },
    (all) => {
      kept = structuredClone(all);
    },
  );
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
