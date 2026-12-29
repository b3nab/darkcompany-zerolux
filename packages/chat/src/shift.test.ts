import { expect, test } from "bun:test";
import { parseEvent } from "./chat";

test("the kernel's notice that a shift changed is heard", () => {
  const notice = { event_id: "e-1", type: "shift.changed", session_id: "s-1" };
  expect(parseEvent(new TextEncoder().encode(JSON.stringify(notice)))).toEqual(
    notice as never,
  );
});
