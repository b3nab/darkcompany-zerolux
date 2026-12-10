import { expect, mock, test } from "bun:test";

// A phone whose documents can be read but no longer written (full, or the write fails).
const disk = new Map<string, string>();
class File {
  name: string;
  constructor(...parts: unknown[]) {
    this.name = parts.map(String).join("/");
  }
  get exists() {
    return disk.has(this.name);
  }
  create() {
    throw new Error("No space left on device");
  }
  writeSync() {
    throw new Error("No space left on device");
  }
  textSync() {
    return disk.get(this.name)!;
  }
  async text() {
    return disk.get(this.name)!;
  }
}
mock.module("expo-file-system", () => ({
  File,
  Directory: File,
  Paths: { document: "documents" },
}));

const { restoreUnsent } = await import("./saved");
const { forgetUnsent, noteUnsent, unsentKept, unsentFor } =
  await import("@zerolux/chat");

test("when the phone cannot write what a kernel did not take, it does not claim it is kept", () => {
  restoreUnsent();
  noteUnsent("https://fixture.example.test", {
    id: "i1",
    session_id: "s1",
    text: "words the person wrote",
    images: [{ media_type: "image/jpeg", data: "AAAA" }],
    mode: "queue",
    after: 0,
    status: "failed",
    error: "The kernel did not answer.",
  });
  expect(unsentFor("https://fixture.example.test")).toHaveLength(1);
  // Nothing reached the disk: a restart would lose it, so leaving must not be allowed on that basis.
  expect(disk.size).toBe(0);
  expect(unsentKept()).toBe(false);
  forgetUnsent("i1");
});
