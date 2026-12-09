import { expect, test } from "bun:test";
import { keptQuestionDraft, questionDraft } from "./answer-draft";
import type { Question } from "./chat";

const questions: Question[] = [
  { id: "color", question: "Which color?", options: [{ label: "Red" }] },
  { id: "notes", question: "Anything to add?", options: [], default: "none" },
  { id: "token", question: "Access token", options: [], secret: true },
];

test("a question form opens with its defaults under what was kept, and a secret answer is never written down", () => {
  const opened = questionDraft(questions);
  expect(opened).toEqual({
    picks: {},
    texts: { color: "", notes: "none", token: "" },
  });

  const written = {
    picks: { color: ["Red"] },
    texts: { color: "", notes: "more", token: "s3cret" },
  };
  const kept = keptQuestionDraft(questions, written);
  expect(kept).toEqual({
    picks: { color: ["Red"] },
    texts: { color: "", notes: "more" },
  });
  // What was written stays as it is in the view.
  expect(written.texts.token).toBe("s3cret");

  // Opened again from what was kept: all of it but the secret, which starts empty.
  const again = questionDraft(questions, JSON.parse(JSON.stringify(kept)));
  expect(again).toEqual({
    picks: { color: ["Red"] },
    texts: { color: "", notes: "more", token: "" },
  });
  // What was kept in another shape opens the form as new.
  expect(questionDraft(questions, {})).toEqual(opened);
});

test("what was written for a question elsewhere comes into the form under the secret it holds", () => {
  const held = {
    picks: {},
    texts: { color: "", notes: "mine", token: "s3cret" },
  };
  // As the voice line keeps a pick it heard: no secret among it.
  const elsewhere = { picks: { color: ["Red"] }, texts: { color: "" } };
  expect(questionDraft(questions, elsewhere, held)).toEqual({
    picks: { color: ["Red"] },
    texts: { color: "", notes: "none", token: "s3cret" },
  });
});
