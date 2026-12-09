import { expect, test } from "bun:test";
import { pathUnder, screenAt } from "./voice-screen";

const aspen = { at: "/session/aspen", record: { sessionId: "aspen" } };

test("a session stays on the screen under the Voice sheet, and leaves it with its screen", () => {
  // Its screen is in front, at its own address.
  let under = pathUnder("/session/aspen", "/");
  expect(screenAt(under, [aspen])).toEqual({ sessionId: "aspen" });
  // The sheet over it changes nothing.
  under = pathUnder("/voice", under);
  expect(screenAt(under, [aspen])).toEqual({ sessionId: "aspen" });
  // Another screen in front, the session's still open behind it: none is on the screen,
  // also with the sheet opened there.
  under = pathUnder("/", under);
  expect(screenAt(under, [aspen])).toBeUndefined();
  under = pathUnder("/voice", under);
  expect(screenAt(under, [aspen])).toBeUndefined();
});

test("an agent's thread shows the chapter its screen says, at the agent's address", () => {
  const thread = { at: "/agent/birch", record: { sessionId: "cedar" } };
  expect(screenAt("/agent/birch", [aspen, thread])).toEqual({
    sessionId: "cedar",
  });
  // The screen behind it is the one in front again once the thread is left.
  expect(screenAt("/session/aspen", [aspen])).toEqual({ sessionId: "aspen" });
});

test("an address is the same however its name is written in it", () => {
  const native = {
    at: "/native/claude:maple olive",
    record: { sessionId: "claude:maple olive", native: true },
  };
  expect(screenAt("/native/claude%3Amaple%20olive", [native])).toEqual(
    native.record,
  );
});
