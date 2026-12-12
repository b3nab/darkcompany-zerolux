import { expect, test } from "bun:test";
import type { Approval } from "@zerolux/chat";
import { askShown } from "./asks";

const ask = (more: Partial<Approval>) =>
  ({
    id: "r1",
    actor_id: "cedar",
    session_id: "s1",
    conversation_id: null,
    delivery_id: null,
    kind: "permission",
    summary: "pi asks for your confirmation",
    details: {},
    status: "pending",
    decision: null,
    scope: null,
    reason: null,
    answer: null,
    native_request_id: "n1",
    created_at: 1,
    ...more,
  }) as Approval;

test("a permission shows what it would do, not only that one is asked", () => {
  const confirm = askShown(
    ask({
      details: {
        method: "confirm",
        title: "Remove the build folder",
        message: "rm -rf ./build",
      },
    }),
  );
  expect(confirm.shown?.text).toContain("Remove the build folder");
  expect(confirm.shown?.text).toContain("rm -rf ./build");
  const run = askShown(
    ask({
      summary: "Bash",
      details: { tool: "Bash", input: { command: "bun run build" } },
    }),
  );
  expect(run.shown?.command).toBe("bun run build");
});

test("a question is asked once, by its form", () => {
  const question = askShown(
    ask({
      kind: "question",
      summary: "Which branch should I deploy?",
      details: {
        questions: [{ id: "q", question: "Which branch should I deploy?" }],
      },
    }),
  );
  expect(question).toEqual({});
});

test("a form keeps what it asks above its fields", () => {
  const form = askShown(
    ask({ kind: "form", summary: "Sign in to the tracker" }),
  );
  expect(form.heading).toBe("Sign in to the tracker");
  expect(form.shown).toBeUndefined();
});
