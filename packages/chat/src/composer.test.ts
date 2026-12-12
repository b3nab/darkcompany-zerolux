import { expect, test } from "bun:test";
import { composerAction } from "./composer";

const at = {
  filled: false,
  interruptible: false,
  transcribing: false,
};

test("an empty box waits on Send, a filled one sends, and a working agent is interrupted", () => {
  expect(composerAction(at)).toBe("send");
  expect(composerAction({ ...at, filled: true })).toBe("send");
  expect(composerAction({ ...at, interruptible: true })).toBe("interrupt");
  expect(composerAction({ ...at, interruptible: true, filled: true })).toBe(
    "send",
  );
});

test("while dictating the button writes what was said, and it waits while transcribing", () => {
  expect(composerAction({ ...at, filled: true, dictating: true })).toBe(
    "write",
  );
  expect(composerAction({ ...at, interruptible: true, dictating: true })).toBe(
    "write",
  );
  expect(composerAction({ ...at, dictating: true, transcribing: true })).toBe(
    "transcribing",
  );
});
