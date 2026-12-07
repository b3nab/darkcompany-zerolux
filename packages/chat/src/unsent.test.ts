import { expect, test } from "bun:test";
import type { SentInput } from "./inputs";
import {
  forgetUnsent,
  keepUnsentIn,
  noteUnsent,
  onUnsent,
  unsentFor,
} from "./unsent";
import type { Unsent } from "./unsent";

const input = (
  id: string,
  status: SentInput["status"],
  error?: string,
): SentInput => ({
  id,
  session_id: "s1",
  text: `words of ${id}`,
  images: [{ media_type: "image/png", data: "AA==" }],
  mode: "queue",
  after: 0,
  status,
  error,
});

test("what a kernel did not take is kept through a restart, with its images, until it is taken or let go", () => {
  let saved: Unsent[] = [];
  keepUnsentIn([], (all) => (saved = JSON.parse(JSON.stringify(all))));
  // On its way, then refused: kept at each step, for its own kernel alone.
  noteUnsent("https://a.test", input("one", "sending"));
  noteUnsent(
    "https://a.test",
    input("two", "failed", "The kernel refused it."),
  );
  noteUnsent("https://b.test", input("three", "sending"));
  expect(saved.map((unsent) => unsent.input.id)).toEqual([
    "one",
    "two",
    "three",
  ]);
  // Taken by its kernel, it is kept no longer.
  forgetUnsent("three");
  expect(saved.map((unsent) => unsent.input.id)).toEqual(["one", "two"]);

  // The app closes and opens again: what it saved is all there is.
  const before = saved;
  for (const id of ["one", "two"]) forgetUnsent(id);
  expect(unsentFor("https://a.test")).toEqual([]);
  let heard = 0;
  const stop = onUnsent(() => heard++);
  keepUnsentIn(before, (all) => (saved = JSON.parse(JSON.stringify(all))));
  stop();
  expect(heard).toBe(1);
  const back = unsentFor("https://a.test");
  expect(back.map((unsent) => [unsent.id, unsent.status])).toEqual([
    ["one", "failed"],
    ["two", "failed"],
  ]);
  // What was only on its way was never confirmed; what was refused keeps why.
  expect(back[0]!.error).toBeString();
  expect(back[1]!.error).toBe("The kernel refused it.");
  expect(back[0]!.images).toEqual([{ media_type: "image/png", data: "AA==" }]);
  expect(unsentFor("https://b.test")).toEqual([]);
  // What is not an input it kept is not read back.
  keepUnsentIn(
    [{ kernel: 1 }, null, { kernel: "x", input: { id: 2 } }],
    () => {},
  );
  expect(unsentFor("x")).toEqual([]);
  for (const id of ["one", "two"]) forgetUnsent(id);
});
