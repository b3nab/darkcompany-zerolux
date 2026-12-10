import { expect, mock, test } from "bun:test";

import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
// Taken before the mock: the module's bindings are replaced in place by it.
const { draftFiles, heldRecordings, useKeptFiles } =
  await import("./draft-files");
// Which place each box gives its attachments: undefined means "kept nowhere".
const places: unknown[] = [];
mock.module("./draft-files", () => ({
  draftFiles,
  heldRecordings,
  useKeptFiles: (kept: unknown, attached: never[], restore: never) => {
    places.push(kept);
    return useKeptFiles(kept as never, attached, restore);
  },
}));
const { NativeSessionView } = await import("./Console");

const nothing = async () => {};
const chat = {
  conversations: [],
  sessions: [],
  outputs: {},
  approvals: [],
  messages: [],
  messagesOf: () => [],
  unsent: [],
  canLeave: () => true,
  leaveReason: () => undefined,
  markSeen: () => {},
  realtime: "live",
  error: "",
  select: () => {},
  follow: () => () => {},
  loadEarlier: nothing,
  continueNative: nothing,
  sentInputs: () => [],
};

test("images attached to a native session's box are kept with its words", () => {
  const html: string = renderToStaticMarkup(
    h(
      MemoryRouter,
      null,
      h(NativeSessionView, {
        native: {
          id: "n-cedar",
          harness: "claude-code",
          title: "Refactor the parser",
          workspace: "/tmp/cedar",
          last_activity_at: 1_000,
          native_session_id: "native-cedar",
          availability: "attachable",
          can_create_context: true,
          reason: null,
        },
        chat: chat as never,
        busy: false,
        perform: async () => true,
      }),
    ),
  );
  expect(html).toContain("<textarea");
  // The box asked where its images are kept, and was given a place.
  expect(places.length).toBeGreaterThan(0);
  expect(places.every((place) => place !== undefined)).toBe(true);
});
