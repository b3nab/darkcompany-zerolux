import { expect, test } from "bun:test";
import type { CodeHighlighterPlugin, HighlightOptions } from "streamdown";
import { highlighterIn } from "@/components/code-worker";

type Result = NonNullable<ReturnType<CodeHighlighterPlugin["highlight"]>>;
/** What a worker was asked, and how the test answers for it. */
function worker() {
  const asked: { id: number; options: HighlightOptions }[] = [];
  const place = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: (message: { id: number; options: HighlightOptions }) =>
      void asked.push(message),
    asked,
    /** The worker's answer to what it was asked: the code's own length stands for its colours. */
    answer(at = 0) {
      const { id, options } = asked[at]!;
      place.onmessage?.({
        data: { id, result: { tokens: [], rootStyle: options.code.length } },
      });
    },
  };
  return place;
}
const block = (code: string, isIncomplete = false): HighlightOptions => ({
  code,
  language: "ts",
  themes: ["github-light", "github-dark"],
  isIncomplete,
});
const colours = (result: Result | null) =>
  result && (result as unknown as { rootStyle: number }).rootStyle;

test("code is coloured by its worker, and told when it is; asked again, it is there at once", () => {
  const place = worker();
  const plugin = highlighterIn(place);
  const told: (number | null)[] = [];
  expect(
    plugin.highlight(block("const a = 1"), (r) => told.push(colours(r))),
  ).toBeNull();
  expect(place.asked.map((ask) => ask.options.code)).toEqual(["const a = 1"]);
  place.answer();
  expect(told).toEqual([11]);
  // A block drawn again, as when its message is: nothing is asked, nothing waits.
  expect(colours(plugin.highlight(block("const a = 1")))).toBe(11);
  expect(place.asked).toHaveLength(1);
});

test("the same code shown twice while it is coloured is asked for once, and both are told", () => {
  const place = worker();
  const plugin = highlighterIn(place);
  const told: string[] = [];
  plugin.highlight(block("let b"), () => told.push("first"));
  plugin.highlight(block("let b"), () => told.push("second"));
  expect(place.asked).toHaveLength(1);
  place.answer();
  expect(told).toEqual(["first", "second"]);
});

test("a block that streams is coloured as far as it has come: what it outgrew while the worker was busy is not asked", () => {
  const place = worker();
  const plugin = highlighterIn(place);
  const told: (number | null)[] = [];
  const tell = (r: Result) => void told.push(colours(r));
  plugin.highlight(block("a", true), tell);
  // The worker is busy with the first: these wait, and each replaces the one before it.
  plugin.highlight(block("ab", true), tell);
  plugin.highlight(block("abc", true), tell);
  // Another block's code waits its turn all the same.
  plugin.highlight(block("other"), tell);
  expect(place.asked.map((ask) => ask.options.code)).toEqual(["a"]);
  place.answer(0);
  expect(place.asked.map((ask) => ask.options.code)).toEqual(["a", "abc"]);
  place.answer(1);
  expect(place.asked.map((ask) => ask.options.code)).toEqual([
    "a",
    "abc",
    "other",
  ]);
  place.answer(2);
  expect(told).toEqual([1, 3, 5]);
  // What streamed is not kept: its block goes on changing.
  expect(plugin.highlight(block("abc", true), tell)).toBeNull();
});

test("a block its worker never answers for does not hold up the ones after it", async () => {
  const place = worker();
  const plugin = highlighterIn(place, undefined, 40);
  const told: (number | null)[] = [];
  plugin.highlight(block("lost"), (r) => told.push(colours(r)));
  plugin.highlight(block("next"), (r) => told.push(colours(r)));
  expect(place.asked.map((ask) => ask.options.code)).toEqual(["lost"]);
  await Bun.sleep(60);
  expect(place.asked.map((ask) => ask.options.code)).toEqual(["lost", "next"]);
  place.answer(1);
  expect(told).toEqual([4]);
});

test("a worker that fails says so, once", () => {
  const place: ReturnType<typeof worker> & { onerror?: (() => void) | null } =
    worker();
  let failed = 0;
  const plugin = highlighterIn(place, () => failed++);
  plugin.highlight(block("x"), () => {});
  const fails = () => (place.onerror as (() => void) | null | undefined)?.();
  fails();
  fails();
  expect(failed).toBe(1);
});
