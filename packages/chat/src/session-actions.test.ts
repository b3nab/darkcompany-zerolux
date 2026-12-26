import { expect, test } from "bun:test";
import type { ChatSession } from "./chat";
import type { UiPiece } from "./extension-ui";
import { sessionMenu, sessionTabs } from "./session-actions";
import type { SessionMenuEntry, SessionMenuItem } from "./session-actions";

const piece = (name: string): UiPiece => ({
  extension: "aspen.git",
  space: "session",
  name,
  title: name,
  view: { kind: "native", entry: `ui/native/${name}.js` },
});
const pieces = [piece("changes"), piece("notes")];
const owner = { mine: true, read: true, write: true };
const writer = { mine: false, read: true, write: true };
const reader = { mine: false, read: true, write: false };
const outsider = { mine: false, read: false, write: false };

test("a session's tabs: its own views, the extensions' in their order, About last, each for whom it is", () => {
  const tabs = (access: typeof owner) =>
    sessionTabs({ access, pieces, counts: {}, running: 0, made: 0 }).map(
      (tab) => tab.key,
    );
  expect(tabs(owner)).toEqual([
    "files",
    "terminal",
    "background",
    "produced",
    "ext:aspen.git/changes",
    "ext:aspen.git/notes",
    "about",
  ]);
  // Writing to it opens a terminal in its folder; following it does not.
  expect(tabs(writer)).toEqual(tabs(owner));
  expect(tabs(reader)).not.toContain("terminal");
  expect(tabs(reader)).toContain("files");
  // Not shared: only what it is.
  expect(tabs(outsider)).toEqual(["about"]);
});

test("each tab counts what it holds for the session: running work, things made, an extension's count", () => {
  const counts = Object.fromEntries(
    sessionTabs({
      access: owner,
      pieces,
      counts: { "aspen.git/changes": 3 },
      running: 1,
      made: 5,
    }).map((tab) => [tab.key, tab.count]),
  );
  expect(counts).toEqual({
    files: 0,
    terminal: 0,
    background: 1,
    produced: 5,
    "ext:aspen.git/changes": 3,
    "ext:aspen.git/notes": 0,
    about: 0,
  });
});

test("only running work reads as the agent's: what was made and what an extension counts are quiet", () => {
  const tones = Object.fromEntries(
    sessionTabs({
      access: owner,
      pieces,
      counts: { "aspen.git/changes": 3 },
      running: 1,
      made: 5,
    }).map((tab) => [tab.key, tab.tone]),
  );
  expect(tones).toEqual({
    files: "muted",
    terminal: "muted",
    background: "agent",
    produced: "muted",
    "ext:aspen.git/changes": "muted",
    "ext:aspen.git/notes": "muted",
    about: "muted",
  });
});

const session = (more: Partial<ChatSession> = {}) =>
  ({
    id: "s1",
    owner_id: "owner",
    shared: null,
    status: "connected",
    pinned_at: null,
    archived_at: null,
    ...more,
  }) as ChatSession;
const done: string[] = [];
const act = {
  rename: () => done.push("rename"),
  update: (changes: object) => done.push(JSON.stringify(changes)),
  fork: () => done.push("fork"),
  ask: () => done.push("ask"),
  continueThere: () => done.push("continue"),
  density: "normal" as const,
  setDensity: (density: string) => done.push(`density:${density}`),
};
const items = (entries: SessionMenuEntry[]) =>
  entries.filter((entry): entry is SessionMenuItem => !("divider" in entry));
// Pressing each entry, its choices included, says what the menu does.
const press = (entries: SessionMenuEntry[]) => {
  done.length = 0;
  for (const item of items(entries))
    for (const one of item.items ?? [item]) one.onPress?.();
  return [...done];
};

test("one's own session's menu organizes, shares, forks and sets density, and nothing in it stops the session", () => {
  expect(press(sessionMenu(session(), owner, act))).toEqual([
    "rename",
    '{"pinned":true}',
    '{"archived":true}',
    '{"shared":null}',
    '{"shared":"read"}',
    '{"shared":"write"}',
    "fork",
    "ask",
    "continue",
    "density:compact",
    "density:normal",
    "density:detailed",
  ]);
  // A session is never stopped by hand: whatever the app can do, the menu does not offer it.
  expect(
    press(
      sessionMenu(session(), owner, {
        ...act,
        stop: () => done.push("stop"),
      } as typeof act),
    ),
  ).not.toContain("stop");
  // Groups are apart, with nothing to part at either end.
  const entries = sessionMenu(session(), owner, act);
  expect("divider" in entries[0]!).toBe(false);
  expect("divider" in entries.at(-1)!).toBe(false);
  expect(entries.filter((entry) => "divider" in entry)).toHaveLength(2);
  // Pinned, archived and shared undo themselves; the current choices are marked.
  const set = sessionMenu(
    session({ pinned_at: 1, archived_at: 1, shared: "read" }),
    owner,
    act,
  );
  expect(press(set).slice(1, 3)).toEqual([
    '{"pinned":false}',
    '{"archived":false}',
  ]);
  const checked = items(set)
    .flatMap((item) => item.items ?? [])
    .map((choice) => choice.checked);
  expect(checked).toEqual([false, true, false, false, true, false]);
});

test("a session of one's agent becomes its main one from its menu, unless it is already, put away or another's work", () => {
  const main = (is: boolean) => ({
    ...act,
    main: { is, make: () => void done.push("main") },
  });
  const mine = { actor_id: "oak", archived_at: null, parent_session_id: null };
  const offers = (patch: Parameters<typeof session>[0], is = false) =>
    press(sessionMenu(session({ ...mine, ...patch }), owner, main(is)));
  expect(offers({})).toContain("main");
  expect(offers({}, true)).not.toContain("main");
  expect(
    items(sessionMenu(session(mine), owner, main(true))).filter(
      (item) => item.checked,
    ),
  ).toHaveLength(1);
  for (const patch of [
    { actor_id: null },
    { archived_at: 1 },
    { parent_session_id: "elm" },
  ])
    expect(offers(patch)).not.toContain("main");
  expect(press(sessionMenu(session(mine), writer, main(false)))).not.toContain(
    "main",
  );
});

test("another person's session: density, for whoever follows it and whoever works in it", () => {
  for (const access of [reader, writer])
    expect(press(sessionMenu(session(), access, act))).toEqual([
      "density:compact",
      "density:normal",
      "density:detailed",
    ]);
});

test("the list's menu opens the session first; what the app lacks is not offered", () => {
  const listed = sessionMenu(session(), owner, {
    ...act,
    ask: undefined,
    continueThere: undefined,
    open: () => done.push("open"),
  });
  const pressed = press(listed);
  expect(pressed[0]).toBe("open");
  expect(pressed).not.toContain("ask");
  expect(pressed).not.toContain("continue");
});

test("Read aloud is offered to whoever sees the session, with its mode marked, where the app has the voice line", () => {
  const readAloud = {
    mode: "requests_and_ends" as const,
    set: (mode: string) => done.push(`read:${mode}`),
  };
  for (const access of [owner, reader]) {
    const entries = sessionMenu(session(), access, { ...act, readAloud });
    expect(press(entries).filter((one) => one.startsWith("read:"))).toEqual([
      "read:everything",
      "read:requests_and_ends",
      "read:off",
    ]);
    // The choices whose press sets what is read.
    const choices = items(entries).find((item) => {
      done.length = 0;
      item.items?.[0]?.onPress?.();
      return done[0]?.startsWith("read:");
    })!.items!;
    expect(choices.map((choice) => choice.checked)).toEqual([
      false,
      true,
      false,
    ]);
  }
  expect(
    press(sessionMenu(session(), reader, act)).some((one) =>
      one.startsWith("read:"),
    ),
  ).toBe(false);
});
