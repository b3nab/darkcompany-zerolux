import { expect, test } from "bun:test";
import { outbox, type Outgoing } from "./chat";
import { ApiError, Unreachable } from "./client";
import { draftOf, returnToDraft, saveDraft } from "./drafts";

test("a waiting chat message the kernel refuses on its resend comes back to its chat's box", async () => {
  let kernel: "down" | "refuses" = "down";
  const post = async (_message: Outgoing) => {
    if (kernel === "down") throw new Unreachable();
    throw new ApiError("Invalid or revoked token", 401);
  };
  const errors: unknown[] = [];
  // As useChat wires it: a refusal is said, and its words go back to the box.
  const box = outbox(
    post,
    () => {},
    (error, message) => {
      errors.push(error);
      returnToDraft(message.conversation_id, message.text);
    },
  );
  // The kernel is away: the send resolves as kept and the box empties.
  await box.send({ conversation_id: "general", id: "m1", text: "first words" });
  // Meanwhile the person starts the next message.
  saveDraft("general", "next thought");
  kernel = "refuses";
  await box.flush();
  expect(errors).toHaveLength(1);
  expect(draftOf("general")).toBe("first words\n\nnext thought");
  // Back twice, the words are there once.
  returnToDraft("general", "first words");
  expect(draftOf("general")).toBe("first words\n\nnext thought");
  saveDraft("general", "");
});
