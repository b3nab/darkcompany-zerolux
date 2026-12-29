import { expect, test } from "bun:test";
import { goalWays } from "./goal";

test("a goal is offered where the harness has one, with only what that harness takes", () => {
  // Codex's is paused, resumed, finished and given tokens to spend.
  expect(goalWays("codex")).toEqual({ states: true, budget: true });
  // Claude Code's has its objective alone.
  expect(goalWays("claude-code")).toEqual({ states: false, budget: false });
  expect(goalWays("pi")).toBeUndefined();
});
