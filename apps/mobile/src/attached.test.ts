import { expect, test } from "bun:test";
import {
  attachedTo,
  dropAttached,
  keepAttached,
  keepAttachedIn,
  moveAttached,
} from "./attached";
import type { AttachedFiles } from "./attached";

/** A phone's documents: files by name, under a folder that an update may move. */
function documents(folder: string, copies = new Set<string>()) {
  let next = copies.size;
  const place: AttachedFiles = {
    keep(uri) {
      const file = `${++next}${uri.slice(uri.lastIndexOf("."))}`;
      copies.add(file);
      return file;
    },
    at: (file) => `${folder}/${file}`,
    has: (file) => copies.has(file),
    remove: (file) => void copies.delete(file),
  };
  return { place, copies };
}

test("what is attached to words not sent yet is found with them after the app starts again", () => {
  let saved: unknown;
  const store = (all: unknown) => (saved = JSON.parse(JSON.stringify(all)));
  const phone = documents("file:///documents/attached");
  keepAttachedIn(undefined, store, phone.place);

  const photos = keepAttached("session-1", [
    { uri: "file:///cache/a.jpg", type: "image/jpeg" },
    { uri: "file:///cache/b.jpg", type: "image/jpeg" },
  ]);
  keepAttached("chat-1", [
    {
      uri: "file:///cache/picked.pdf",
      name: "Report.pdf",
      type: "application/pdf",
    },
  ]);
  // Each is among the phone's own files now, not where it was picked.
  expect(photos.map((photo) => photo.uri)).toEqual([
    "file:///documents/attached/1.jpg",
    "file:///documents/attached/2.jpg",
  ]);
  expect(attachedTo("session-1")).toEqual(photos);

  // The app closes and opens again after an update that moved its documents.
  const moved = documents("file:///elsewhere/attached", phone.copies);
  keepAttachedIn(saved, store, moved.place);
  expect(attachedTo("session-1")).toEqual([
    {
      uri: "file:///elsewhere/attached/1.jpg",
      name: "a.jpg",
      type: "image/jpeg",
    },
    {
      uri: "file:///elsewhere/attached/2.jpg",
      name: "b.jpg",
      type: "image/jpeg",
    },
  ]);
  expect(attachedTo("chat-1")).toEqual([
    {
      uri: "file:///elsewhere/attached/3.pdf",
      name: "Report.pdf",
      type: "application/pdf",
    },
  ]);
  expect(attachedTo("another")).toEqual([]);
});

test("what its person takes off, or what went with the words, is kept no longer", () => {
  let saved: unknown;
  const store = (all: unknown) => (saved = JSON.parse(JSON.stringify(all)));
  const phone = documents("file:///documents/attached");
  keepAttachedIn(undefined, store, phone.place);
  const [first, second] = keepAttached("session-1", [
    { uri: "file:///cache/a.jpg" },
    { uri: "file:///cache/b.jpg" },
  ]);
  const [other] = keepAttached("session-2", [{ uri: "file:///cache/c.jpg" }]);

  dropAttached("session-1", [first!.uri]);
  expect(attachedTo("session-1")).toEqual([second!]);
  expect([...phone.copies]).toEqual(["2.jpg", "3.jpg"]);
  // Another draft's are its own.
  dropAttached("session-1", [other!.uri]);
  expect(attachedTo("session-2")).toEqual([other!]);

  dropAttached("session-1", [second!.uri]);
  keepAttachedIn(saved, store, phone.place);
  expect(attachedTo("session-1")).toEqual([]);
  expect(attachedTo("session-2")).toEqual([other!]);
  expect([...phone.copies]).toEqual(["3.jpg"]);
});

test("a file the phone no longer has is not offered, and what was saved in another shape is not read", () => {
  const phone = documents(
    "file:///documents/attached",
    new Set(["1.jpg", "9.jpg"]),
  );
  keepAttachedIn(
    {
      "session-1": [
        { file: "1.jpg", name: "a.jpg" },
        { file: "2.jpg", name: "b.jpg" },
      ],
      "session-2": [{ file: "3.jpg", name: "c.jpg" }],
      "session-3": [{ file: 9, name: "d.jpg" }, null, "9.jpg"],
      "session-4": "9.jpg",
    },
    () => {},
    phone.place,
  );
  expect(attachedTo("session-1").map((one) => one.name)).toEqual(["a.jpg"]);
  for (const key of ["session-2", "session-3", "session-4"])
    expect(attachedTo(key)).toEqual([]);
});

test("what is attached under one key goes on under another, after what that one has, and is kept", () => {
  let saved: unknown;
  const store = (all: unknown) => (saved = JSON.parse(JSON.stringify(all)));
  const phone = documents("file:///documents/attached");
  keepAttachedIn(undefined, store, phone.place);
  keepAttached("agent:aspen", [{ uri: "file:///cache/a.jpg" }]);
  keepAttached("session-1", [{ uri: "file:///cache/b.jpg" }]);

  moveAttached("session-1", "agent:aspen");
  expect(attachedTo("session-1")).toEqual([]);
  expect(attachedTo("agent:aspen").map((one) => one.name)).toEqual([
    "a.jpg",
    "b.jpg",
  ]);
  // The files themselves stay: after the app starts again both are found there.
  expect(phone.copies.size).toBe(2);
  keepAttachedIn(saved, store, phone.place);
  expect(attachedTo("agent:aspen")).toHaveLength(2);
  expect(attachedTo("session-1")).toEqual([]);
  // Nothing under the first key, or the same key twice: nothing changes.
  moveAttached("session-2", "agent:aspen");
  moveAttached("agent:aspen", "agent:aspen");
  expect(attachedTo("agent:aspen")).toHaveLength(2);
});
