import { expect, test } from "bun:test";
import { recall, sentWords } from "./recall";
import type { Recalling } from "./recall";

const sent = ["first", "/compact", "line one\nline two"];
const at = (text: string, cursor = text.length) => ({
  text,
  start: cursor,
  end: cursor,
});

/** Presses the keys one after the other, the cursor where a recall leaves it: at the end. */
function press(keys: ("up" | "down")[], history = sent) {
  let text = "";
  let going: Recalling | undefined;
  for (const key of keys) {
    const next = recall(history, at(text), going, key);
    if (!next) break;
    ({ text, going } = next);
  }
  return { text, going };
}

test("from an empty box, Up goes back through what was sent, latest first, and stays on the earliest", () => {
  expect(press(["up"]).text).toBe("line one\nline two");
  expect(press(["up", "up"]).text).toBe("/compact");
  expect(press(["up", "up", "up"]).text).toBe("first");
  expect(press(["up", "up", "up", "up"]).text).toBe("first");
  // The earliest one known: more of the record may hold earlier ones.
  expect(recall(sent, at(""), undefined, "up")?.oldest).toBe(false);
  expect(recall(["only"], at(""), undefined, "up")?.oldest).toBe(true);
});

test("Down comes forward again, and past the latest the box is empty", () => {
  expect(press(["up", "up", "down"]).text).toBe("line one\nline two");
  const back = press(["up", "up", "down", "down"]);
  expect(back.text).toBe("");
  expect(back.going).toBeUndefined();
  // Down goes nowhere unless something is being gone through.
  expect(recall(sent, at(""), undefined, "down")).toBeUndefined();
});

test("words the person wrote are never replaced: there the arrows are the box's own", () => {
  for (const cursor of [0, 4, 14]) {
    expect(
      recall(sent, at("half a thought", cursor), undefined, "up"),
    ).toBeUndefined();
    expect(
      recall(sent, at("half a thought", cursor), undefined, "down"),
    ).toBeUndefined();
  }
  // An entry the person changed is theirs too, from wherever in it.
  const shown = recall(sent, at(""), undefined, "up")!;
  const changed = `${shown.text} and more`;
  for (const cursor of [0, changed.length]) {
    expect(
      recall(sent, at(changed, cursor), shown.going, "up"),
    ).toBeUndefined();
    expect(
      recall(sent, at(changed, cursor), shown.going, "down"),
    ).toBeUndefined();
  }
});

test("inside an entry shown the arrows move through its lines; from either end they go on", () => {
  const shown = recall(sent, at(""), undefined, "up")!;
  expect(recall(sent, at(shown.text, 3), shown.going, "up")).toBeUndefined();
  expect(recall(sent, at(shown.text, 3), shown.going, "down")).toBeUndefined();
  // Part of it chosen: the arrows are the box's own.
  expect(
    recall(sent, { text: shown.text, start: 0, end: 4 }, shown.going, "up"),
  ).toBeUndefined();
  expect(recall(sent, at(shown.text, 0), shown.going, "up")?.text).toBe(
    "/compact",
  );
  expect(recall(sent, at(shown.text), shown.going, "up")?.text).toBe(
    "/compact",
  );
});

test("with nothing sent yet the arrows do nothing of this", () => {
  expect(recall([], at(""), undefined, "up")).toBeUndefined();
});

test("what was sent twice in a row is one entry, and empty words are none", () => {
  expect(sentWords(["a", "a", " a ", "", "b", "a"])).toEqual(["a", "b", "a"]);
});

test("as earlier ones are read, the entry shown stays the one shown", () => {
  const shown = press(["up", "up"]);
  expect(shown.text).toBe("/compact");
  const longer = ["older", "oldest but one", ...sent];
  expect(recall(longer, at(shown.text), shown.going, "up")?.text).toBe("first");
});
