import { expect, test } from "bun:test";
import {
  across,
  add,
  addressOf,
  arrange,
  beside,
  close,
  closeOthers,
  frontOf,
  home,
  inRoom,
  isBrowse,
  keyOf,
  over,
  pathOf,
  pin,
  reopen,
  show,
  START,
  startWith,
  step,
  turn,
  visit,
} from "./browse";
import type { Browse } from "./browse";

const paths = (b: Browse) => b.groups.map((group) => group.map(pathOf));
const current = (b: Browse) => frontOf(b)!.id;

test("each tab keeps its own history, replacing a changed query and discarding a fork's forward pages", () => {
  const b = visit(visit(startWith("/"), "/org?actor=a"), "/org?actor=b");
  expect(frontOf(b)!.paths).toEqual(["/", "/org?actor=b"]);
  const c = add(b, "/console/a");
  const back = step(turn(c, -1), -1);
  expect(addressOf(back)).toBe("/");
  expect(addressOf(step(back, 1))).toBe("/org?actor=b");
  const fork = visit(back, "/chats/one");
  expect(step(fork, 1)).toBe(fork);
  expect(addressOf(turn(fork, 1))).toBe("/console/a");
  expect(frontOf(b)!.paths).toEqual(["/", "/org?actor=b"]);
});

test("visiting an open page brings it forward across panes, with settings and extensions each sharing a tab", () => {
  const b = beside(startWith("/settings/profile"), "/extensions");
  const c = visit(b, "/settings/general");
  expect(c.focus).toBe(0);
  expect(paths(visit(c, "/extensions/marketplace?from=x"))).toEqual([
    ["/settings/general"],
    ["/extensions/marketplace?from=x"],
  ]);
  expect(keyOf("/extensionstwo")).toBe("/extensionstwo");
  expect(beside(c, "/extensions").focus).toBe(1);
});

test("a meeting stays open while another room or page is in front", () => {
  const a = visit(startWith("/chats/a"), "/meetings?room=a");
  expect(inRoom(frontOf(a)!)).toBe(true);
  const b = visit(visit(a, "/meetings?room=b"), "/console/c");
  expect(paths(b)).toEqual([
    ["/chats/a", "/meetings?room=a", "/meetings?room=b", "/console/c"],
  ]);
  expect(current(visit(b, "/meetings?room=a"))).toBe(current(a));
});

test("background opens, reordering and closing the others respect pinned tabs", () => {
  const a = startWith("/org");
  const b = pin(a, 0, current(a), true);
  const c = add(visit(b, "/console/a"), "/chats/b", true);
  expect(addressOf(c)).toBe("/console/a");
  const moved = arrange(c, 0, c.groups[0]!.map((t) => t.id).reverse());
  expect(paths(moved)).toEqual([["/org", "/chats/b", "/console/a"]]);
  const kept = closeOthers(moved, 0, current(moved));
  expect(paths(kept)).toEqual([["/org", "/console/a"]]);
  const opened = reopen(close(kept, 0, current(a)));
  expect(paths(opened)).toEqual([["/org", "/console/a"]]);
  expect(frontOf(opened)?.pinned).toBe(true);
});

test("moving the only tab leaves a new page, an empty pane closes, and reopening keeps the last page's history", () => {
  const a = visit(startWith("/org"), "/chats/a");
  const b = across(a, 0, current(a));
  expect(paths(b)).toEqual([[START], ["/chats/a"]]);
  const c = close(b, 1, current(a));
  expect(paths(c)).toEqual([[START]]);
  const d = reopen(close(c, 0, current(c)));
  expect(addressOf(step(d, -1))).toBe("/org");
  expect(d.closed).toEqual([]);
  expect(isBrowse(JSON.parse(JSON.stringify(d)))).toBe(true);
  expect(isBrowse(show(d, 0, "missing"))).toBe(false);
  expect(isBrowse({ ...d, closed: [{}] })).toBe(false);
  expect(isBrowse({ ...d, groups: [[null]] })).toBe(false);
});

test("the home is the first tab and stays, whatever is opened, moved or closed", () => {
  const start = home(startWith("/chats/a"));
  expect(paths(start)).toEqual([["/", "/chats/a"]]);
  // It comes without taking the place of the page one is on, once.
  expect(addressOf(start)).toBe("/chats/a");
  expect(home(start)).toBe(start);
  const first = start.groups[0]![0]!.id;
  const at = show(start, 0, first);
  // From it, a page opens in a tab of its own.
  expect(paths(visit(at, "/org"))).toEqual([["/", "/org", "/chats/a"]]);
  for (const same of [
    close(at, 0, first),
    across(at, 0, first),
    home(pin(at, 0, first, false)),
    home(arrange(at, 0, at.groups[0]!.map((t) => t.id).reverse())),
  ])
    expect(paths(same)).toEqual([["/", "/chats/a"]]);
  // Another pinned after it, and all the rest closed: it is still the first.
  const pinned = home(pin(at, 0, current(start), true));
  expect(paths(pinned)).toEqual([["/", "/chats/a"]]);
  const alone = home(close(start, 0, current(start)));
  expect(paths(alone)).toEqual([["/"]]);
  // Kept from before it stood there: the tab that was on it becomes it.
  const before = visit(add(startWith("/org"), "/"), "/");
  const now = home(before);
  expect(paths(now)).toEqual([["/", "/org"]]);
  expect(current(now)).toBe(current(before));
  expect(isBrowse(now)).toBe(true);
});

test("a call from a chat takes the place of the page that rang, and back is that chat", () => {
  const b = visit(
    visit(startWith("/chats/a"), "/meetings?chat=a"),
    "/meetings?room=r",
  );
  expect(paths(b)).toEqual([["/meetings?room=r"]]);
  expect(addressOf(step(b, -1))).toBe("/chats/a");
  // Asked for from a page of its own, a room is a tab of its own.
  expect(paths(visit(startWith("/org"), "/meetings?room=r"))).toEqual([
    ["/org", "/meetings?room=r"],
  ]);
});

test("what a tab was on is over: another page takes its place, or the tab that page has comes forward", () => {
  const call = visit(home(startWith("/chats/a")), "/meetings?room=r");
  const left = over(call, current(call), "/meetings");
  expect(paths(left)).toEqual([["/", "/chats/a", "/meetings"]]);
  expect(addressOf(left)).toBe("/meetings");
  const both = visit(add(startWith("/meetings"), "/org"), "/meetings?room=r");
  const one = over(both, current(both), "/meetings");
  expect(paths(one)).toEqual([["/meetings", "/org"]]);
  expect(addressOf(one)).toBe("/meetings");
  // Nor does it come back among those closed.
  expect(one.closed).toEqual([]);
  // Over behind another, it goes without taking one from where one is.
  const behind = show(both, 0, both.groups[0]!.at(-2)!.id);
  const quiet = over(behind, current(both), "/chats/a");
  expect(addressOf(quiet)).toBe("/org");
  expect(quiet.groups[0]!.some(inRoom)).toBe(false);
});
