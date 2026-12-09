import { expect, test } from "bun:test";
import type { Approval, Chat, FormField, Question } from "./index";
import {
  matchVoiceRequest,
  respondToVoiceRequest,
  voiceRequestAvailable,
} from "./voice-request";
import type { VoiceRequestContext } from "./voice-request";

const approval: Approval = {
  id: "r1",
  actor_id: null,
  session_id: "s1",
  conversation_id: null,
  delivery_id: null,
  kind: "permission",
  summary: "",
  details: { scopes: ["once", "session"] },
  status: "pending",
  decision: null,
  scope: null,
  reason: null,
  answer: null,
  native_request_id: "native-9",
  created_at: 0,
};
const questions = (...questions: Question[]): Approval => ({
  ...approval,
  kind: "question",
  details: { questions },
});
const form = (
  fields: Record<string, FormField>,
  required: string[] = Object.keys(fields),
): Approval => ({
  ...approval,
  kind: "form",
  details: {
    mode: "form",
    schema: { type: "object", properties: fields, required },
  },
});
function chat() {
  const calls: unknown[][] = [];
  return {
    calls,
    async decide(...args: Parameters<Chat["decide"]>) {
      calls.push(args);
    },
    async answer(...args: Parameters<Chat["answer"]>) {
      calls.push(args);
    },
  };
}

test("permission replies accept whole offered scopes in either language and preserve a denial reason", async () => {
  const client = chat();
  for (const said of [
    "always allow",
    "non consentire una volta",
    "Allow once and always",
    "",
    "yesterday we said allow once",
  ]) {
    expect(await respondToVoiceRequest(client, approval, said)).toBeUndefined();
  }
  expect(client.calls).toHaveLength(0);
  await respondToVoiceRequest(client, approval, "Per questa sessione.");
  await respondToVoiceRequest(client, approval, "Allow once!");
  await respondToVoiceRequest(
    client,
    approval,
    "Nega, perché Usa il file A-51.",
  );
  expect(client.calls).toEqual([
    [approval.id, "allow", { scope: "session" }],
    [approval.id, "allow", { scope: "once" }],
    [approval.id, "deny", { reason: "Usa il file A-51." }],
  ]);
  expect(
    matchVoiceRequest({ ...approval, status: "resolved" }, "deny"),
  ).toBeUndefined();
  expect(
    matchVoiceRequest({ ...approval, details: {} }, "sempre"),
  ).toBeUndefined();
});

test("questions accept only their own labels or explicitly open text and keep independent answers", async () => {
  const request = questions(
    {
      id: "q1",
      question: "?",
      options: [{ label: "Biànco" }, { label: "Verde" }],
    },
    { id: "q2", question: "?", options: [], other: true },
  );
  const client = chat();
  expect(matchVoiceRequest(request, "does not match")).toBeUndefined();
  let context: VoiceRequestContext = {};
  const picked = await respondToVoiceRequest(
    client,
    request,
    "bianco",
    context,
  );
  expect(picked?.kind).toBe("draft");
  if (picked?.kind !== "draft") throw Error();
  context = picked.draft;
  await respondToVoiceRequest(client, request, "Text B!", context);
  expect(client.calls).toEqual([
    [request.id, { answers: { q1: ["Biànco"], q2: ["Text B!"] } }],
  ]);
});

test("a secret has no voice target, including in a mixed question, and never reaches a submission", async () => {
  const client = chat();
  const request = questions({
    id: "q",
    question: "?",
    options: [],
    other: true,
    secret: true,
  });
  expect(voiceRequestAvailable(request)).toBe(false);
  expect(await respondToVoiceRequest(client, request, "12345")).toBeUndefined();
  expect(
    await respondToVoiceRequest(
      client,
      { ...request, status: "resolved" },
      "decline",
    ),
  ).toBeUndefined();
  const mixed = questions(
    { id: "q1", question: "?", options: [], other: true },
    { id: "q2", question: "?", options: [], other: true, secret: true },
  );
  expect(voiceRequestAvailable(mixed, { field: "q1" })).toBe(true);
  expect(voiceRequestAvailable(mixed, { field: "q2" })).toBe(false);
  expect(matchVoiceRequest(mixed, "12345", { field: "q2" })).toBeUndefined();
  expect(client.calls).toHaveLength(0);
});

test("a form maps labels to wire values, validates ranges, handles boolean and multiple values", async () => {
  const request = form({
    n: { type: "integer", minimum: 1, maximum: 5 },
    tags: {
      type: "array",
      items: {
        anyOf: [
          { const: "r", title: "Red" },
          { const: "b", title: "Blue" },
        ],
      },
    },
    flag: { type: "boolean" },
  });
  const client = chat();
  expect(matchVoiceRequest(request, "9")).toBeUndefined();
  let context: VoiceRequestContext = {};
  for (const said of ["3", "Red and blue"]) {
    const next = await respondToVoiceRequest(client, request, said, context);
    if (next?.kind !== "draft") throw Error();
    context = next.draft;
  }
  await respondToVoiceRequest(client, request, "Sì.", context);
  expect(client.calls).toEqual([
    [
      request.id,
      { action: "accept", content: { n: 3, tags: ["r", "b"], flag: true } },
    ],
  ]);
});

test("URL requests accept completion or decline, never arbitrary text or a non-offered action", async () => {
  const client = chat();
  const request: Approval = {
    ...approval,
    kind: "form",
    details: { mode: "url", url: "https://example.test/" },
  };
  for (const said of ["cancel", "I am almost done", "allow"])
    await respondToVoiceRequest(client, request, said);
  expect(client.calls).toHaveLength(0);
  await respondToVoiceRequest(client, request, "Fatto.");
  await respondToVoiceRequest(client, request, "Decline");
  expect(client.calls).toEqual([
    [request.id, { action: "accept" }],
    [request.id, { action: "decline" }],
  ]);
});

test("microphone arming selects the same form field as delivery after defaults are loaded", async () => {
  const request = form({
    n: { type: "integer", default: 1 },
    password: { type: "string", format: "password" } as FormField,
  });
  expect(voiceRequestAvailable(request)).toBe(false);
  const client = chat();
  expect(await respondToVoiceRequest(client, request, "12345")).toBeUndefined();
  expect(client.calls).toHaveLength(0);
});

test("an ambiguous label shared with a form action cannot send or decline the request", async () => {
  const client = chat();
  const options = questions({
    id: "q",
    question: "?",
    options: [{ label: "Decline" }, { label: "Answer" }],
  });
  expect(
    await respondToVoiceRequest(client, options, "Decline"),
  ).toBeUndefined();
  expect(
    await respondToVoiceRequest(client, options, "Answer"),
  ).toBeUndefined();
  expect(client.calls).toHaveLength(0);
});

test("the selected answer is retained before a failed delivery", async () => {
  const request = questions({
    id: "q",
    question: "?",
    options: [],
    other: true,
  });
  const kept: VoiceRequestContext[] = [];
  const client = chat();
  client.answer = async () => {
    throw Error();
  };
  await expect(
    respondToVoiceRequest(client, request, "One.", {}, (draft) =>
      kept.push(draft),
    ),
  ).rejects.toThrow();
  expect(kept[0]?.questions?.texts.q).toBe("One.");
});

test("an unqualified permission can only authorize one use; negation never authorizes a scope", () => {
  for (const scope of ["session", "always"]) {
    const request = { ...approval, details: { scopes: [scope] } };
    expect(matchVoiceRequest(request, "Allow")).toBeUndefined();
    expect(matchVoiceRequest(request, "Consenti.")).toBeUndefined();
    expect(matchVoiceRequest(request, "Don't always allow")).toBeUndefined();
    expect(
      matchVoiceRequest(request, "Non consentire per questa sessione"),
    ).toBeUndefined();
    expect(matchVoiceRequest(request, "Do not deny")).toBeUndefined();
  }
  expect(
    matchVoiceRequest({ ...approval, details: {} }, "Allow"),
  ).toMatchObject({ kind: "decision", decision: "allow", scope: "once" });
});
