import { expect, test } from "bun:test";
import { parseEvent } from "./chat";
import { shiftSegments, shiftWindow } from "./shift";
import type { Shift } from "./shift";

const ASPEN = "0b7c2f1e-0000-4000-8000-0000000000a1";
const BIRCH = "0b7c2f1e-0000-4000-8000-0000000000b2";

test("a lane is drawn from the kernel's segments, what still holds reaching now", () => {
  const { start, end } = shiftWindow(Date.UTC(2000, 0, 1, 7, 30));
  const shift: Shift = {
    from: start,
    to: end,
    now: start + 5000,
    lanes: {
      [ASPEN]: [
        { kind: "unobserved", from: start, to: start + 1000 },
        { kind: "working", from: start + 1000, to: start + 2000 },
        { kind: "failed", from: start + 2000, to: start + 3000, reason: "r" },
        { kind: "asks", from: start + 3000, to: null },
      ],
    },
  };
  expect(shiftSegments(shift, ASPEN, start + 9000)).toEqual([
    { kind: "unobserved", from: start, to: start + 1000 },
    { kind: "working", from: start + 1000, to: start + 2000 },
    { kind: "failed", from: start + 2000, to: start + 3000, reason: "r" },
    { kind: "asks", from: start + 3000, to: start + 9000 },
  ]);
  // Someone the kernel said nothing of, or nothing read yet: an empty lane.
  expect(shiftSegments(shift, BIRCH, start)).toEqual([]);
  expect(shiftSegments(undefined, ASPEN, start)).toEqual([]);
});

test("the kernel's notice that a shift changed is heard", () => {
  const notice = { event_id: "e-1", type: "shift.changed", session_id: "s-1" };
  expect(parseEvent(new TextEncoder().encode(JSON.stringify(notice)))).toEqual(
    notice as never,
  );
});
