import { expect, test } from "bun:test";
import {
  draftOf,
  draftsKept,
  keepDraftsIn,
  saveDraft,
  typedSince,
} from "./drafts";

test("a chat keeps its unsent text until it is sent or emptied, and a client can keep it", () => {
  const saved: Record<string, string>[] = [];
  keepDraftsIn({ general: "from before", broken: 3 }, (all) => saved.push(all));
  expect(draftOf("general")).toBe("from before");
  expect(draftOf("broken")).toBe("");
  saveDraft("aspen", "half a thought");
  expect(draftOf("aspen")).toBe("half a thought");
  expect(draftOf("general")).toBe("from before");
  // Saved again only when it changes.
  saveDraft("aspen", "half a thought");
  saveDraft("general", "");
  expect(draftOf("general")).toBe("");
  expect(saved).toEqual([
    { general: "from before", aspen: "half a thought" },
    { aspen: "half a thought" },
  ]);
  saveDraft("aspen", "");
});

test("what goes leaves a box with what was typed after it meanwhile, and nothing else of it", () => {
  expect(typedSince("Run the tests", "Run the tests")).toBe("");
  expect(typedSince("Run the tests then lint", "Run the tests")).toBe(
    "then lint",
  );
  // The box was rewritten meanwhile: it stays as it is.
  expect(typedSince("Something else", "Run the tests")).toBe("Something else");
});

test("a write of the drafts that fails is told until one goes through again", () => {
  let full = true;
  keepDraftsIn({}, () => {
    if (full) throw new Error("QuotaExceededError");
  });
  saveDraft("birch", "words not kept");
  expect(draftsKept()).toBe(false);
  full = false;
  saveDraft("birch", "words kept");
  expect(draftsKept()).toBe(true);
  saveDraft("birch", "");
});
