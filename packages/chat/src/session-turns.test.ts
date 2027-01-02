import { expect, test } from "bun:test";
import { sessionBlocks } from "./session-events";
import type { SessionEvent } from "./session-events";
import { sessionPlan, sessionTurns, turnWidths } from "./session-turns";
import type { RecordedTurn } from "./session-turns";

const time = (minute: number) =>
  `2026-12-31T10:${String(minute).padStart(2, "0")}:00Z`;
const ms = (minute: number) => Date.parse(time(minute));
const input = (at: number, text: string, minute: number): SessionEvent => ({
  at,
  time: time(minute),
  type: "input",
  text,
  chat: null,
  delivery: null,
});
const said = (at: number, minute: number): SessionEvent => ({
  at,
  time: time(minute),
  type: "text",
  text: "ok",
});
const recorded = (
  at: number,
  words: string,
  from: number,
  to: number | null,
): RecordedTurn => ({
  at,
  words,
  from: time(from),
  to: to === null ? null : time(to),
  failed: false,
});
const read = (
  before: RecordedTurn[],
  events: SessionEvent[],
  working = false,
) => sessionTurns(before, events, sessionBlocks(events), working);

test("the turns of a session are all there, whatever part of its record is read", () => {
  const whole = [
    recorded(0, "first", 1, 5),
    recorded(20, "second", 6, 9),
    recorded(60, "third", 12, 13),
  ];
  const turn = (at: number, words: string, from: number, to: number) => ({
    at,
    words,
    from: ms(from),
    to: ms(to),
    failed: false,
  });
  // Nothing read yet, then a page that begins inside the second, then all of it.
  expect(read(whole, []).map((t) => t.words)).toEqual([
    "first",
    "second",
    "third",
  ]);
  const page = [said(40, 10), input(60, "third\nand more", 12), said(80, 14)];
  expect(read(whole, page)).toEqual([
    turn(0, "first", 1, 5),
    turn(20, "second", 6, 10),
    turn(60, "third", 12, 14),
  ]);
  const all = [input(0, "first", 1), said(5, 5), input(20, "second", 6)];
  expect(read(whole, [...all, ...page]).map((t) => t.at)).toEqual([0, 20, 60]);
  // The one at work runs, even when it was asked before what is read.
  expect(read(whole.slice(0, 2), [said(40, 10)], true).at(-1)).toMatchObject({
    at: 20,
    to: null,
  });
});

test("a turn corrected later is none of the session's, though it was asked before what is read", () => {
  const whole = [recorded(0, "first", 1, 5), recorded(20, "second", 6, 9)];
  const page: SessionEvent[] = [
    { at: 60, time: time(12), type: "input_edited", before: 20 },
    input(60, "corrected", 12),
  ];
  expect(read(whole, page).map((t) => t.words)).toEqual(["first", "corrected"]);
});

test("a session's plan is there, however long ago it was written, and what is read moves it on", () => {
  const call = (at: number, id: string, step: string): SessionEvent[] => [
    {
      at,
      time: time(1),
      type: "tool_call",
      id,
      name: "update_plan",
      input: { plan: [{ step, status: "pending" }] },
    },
    {
      at: at + 1,
      time: time(1),
      type: "tool_result",
      id,
      output: "",
      error: false,
    },
  ];
  const steps = (recorded: SessionEvent[], events: SessionEvent[]) =>
    sessionPlan(recorded, events, sessionBlocks(events))?.map(
      ({ text }) => text,
    );
  const long = [input(50, "go on", 5), said(60, 6)];
  expect(steps([], long)).toBeUndefined();
  expect(steps(call(10, "a", "aspen"), long)).toEqual(["aspen"]);
  expect(
    steps(call(10, "a", "aspen"), [...long, ...call(70, "b", "birch")]),
  ).toEqual(["birch"]);
  // What is read says it itself: it is not told twice.
  expect(steps(call(50, "a", "aspen"), call(50, "a", "aspen"))).toEqual([
    "aspen",
  ]);
});

test("the turns fill the line while they fit, and take their least once they do not", () => {
  const sum = (widths: number[]) => widths.reduce((a, b) => a + b, 0);
  const few = turnWidths([1, 1, 20], 200);
  expect(sum(few)).toBeCloseTo(200);
  expect(Math.min(...few)).toBeGreaterThanOrEqual(6);
  const many = turnWidths(
    Array.from({ length: 200 }, (_, i) => (i % 10 ? 1 : 8)),
    340,
  );
  expect(sum(many)).toBeGreaterThan(340);
  expect(Math.min(...many)).toBe(6);
  expect(many[0]).toBeGreaterThan(many[1]!);
  expect(turnWidths([], 100)).toEqual([]);
});
