import { expect, test } from "bun:test";
import { leavesOrFollows, pushed } from "./reading";

test("only the reader leaves the bottom: a scroll that came from what changed size keeps following", () => {
  // At the bottom it is followed, whoever scrolled there.
  expect(leavesOrFollows(false, 0, true)).toBe(true);
  expect(leavesOrFollows(false, 3, false)).toBe(true);
  // Away from it, the reader's own scroll stops following.
  expect(leavesOrFollows(true, 400, true)).toBe(false);
  // The box shrinking after a send, or new work coming in, moves the view too: nobody
  // chose that, so what was followed still is, and a place being read stays read.
  expect(leavesOrFollows(true, 400, false)).toBe(true);
  expect(leavesOrFollows(false, 400, false)).toBe(false);
});

test("what is read is put back by as much as what changed size pushed it, never by what the reader scrolled", () => {
  // Marked 300 px below the top of the view, the view at 5000.
  const marked = { top: 300, at: 5000 };
  // The reader scrolled up by 90 and nothing changed size: it is 90 lower, as it should.
  expect(pushed(marked, { top: 390, at: 4910 })).toBe(0);
  // A part above grew by 240 while they scrolled: only those 240 are to be put back.
  expect(pushed(marked, { top: 630, at: 4910 })).toBe(240);
  // One above shrank by 963 with no scroll at all.
  expect(pushed(marked, { top: -663, at: 5000 })).toBe(-963);
});
