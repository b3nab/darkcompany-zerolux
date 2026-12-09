import { questionDraft, type QuestionDraft } from "./answer-draft";
import type {
  Approval,
  ApprovalScope,
  FormAnswer,
  FormField,
  QuestionAnswer,
} from "./chat";
import {
  fieldChoices,
  formAnswer,
  formOf,
  questionAnswer,
  questionsOf,
  scopeLabels,
  scopesOf,
} from "./requests";
import type { Chat } from "./useChat";

export interface VoiceRequestContext {
  /** The question or field currently shown. Otherwise advance to the first unanswered one. */
  field?: string;
  questions?: QuestionDraft;
  values?: Record<string, unknown>;
}

export type VoiceRequestChoice =
  | {
      kind: "decision";
      decision: "allow" | "deny";
      scope?: ApprovalScope;
      reason?: string;
    }
  | {
      kind: "answer";
      answer: QuestionAnswer | FormAnswer;
      draft?: VoiceRequestContext;
    }
  | { kind: "draft"; draft: VoiceRequestContext };

const words = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const scopes: Record<ApprovalScope, string[]> = {
  once: [
    "allow",
    "consenti",
    "permetti",
    "once",
    "consenti una volta",
    "permetti una volta",
    "una volta",
  ],
  session: [
    "for this session",
    "for the session",
    "per questa sessione",
    "consenti per questa sessione",
    "permetti per questa sessione",
  ],
  always: [
    "always",
    "allow always",
    "sempre",
    "consenti sempre",
    "permetti sempre",
  ],
};

function permission(
  approval: Approval,
  said: string,
): VoiceRequestChoice | undefined {
  const spoken = words(said);
  const deny =
    /^(?:deny|nega|rifiuta)(?:\s*[,.:;-]?\s+(?:because|perch[eé])\s+(.+)|[.!?]?)$/iu.exec(
      said.trim(),
    );
  if (deny)
    return {
      kind: "decision",
      decision: "deny",
      ...(deny[1] && { reason: deny[1].trim() }),
    };
  const offered = scopesOf(approval);
  const scope = offered.find((s) =>
    [words(scopeLabels[s]), ...scopes[s]].includes(spoken),
  );
  if (scope) return { kind: "decision", decision: "allow", scope };
}

/** Match a whole label first, even when it contains “and”. Preserve the wire value. */
function selections(
  said: string,
  choices: { label: string; value: string }[],
  multiple: boolean,
) {
  function one(label: string) {
    const matches = choices.filter((c) => words(c.label) === words(label));
    return matches.length === 1 ? matches[0]!.value : undefined;
  }
  const exact = one(said);
  if (exact !== undefined) return [exact];
  if (!multiple) return undefined;
  const parts = said.split(/\s*(?:[,;]|\s+(?:and|e)\s+)\s*/iu);
  if (parts.length < 2) return undefined;
  const picked = parts.map(one);
  return picked.every((v): v is string => v !== undefined)
    ? [...new Set(picked)]
    : undefined;
}

const fieldSecret = (field: FormField | undefined) =>
  field &&
  (("writeOnly" in field && field.writeOnly === true) ||
    ("format" in field && field.format === "password") ||
    ("secret" in field && field.secret === true));

function currentQuestion(approval: Approval, context: VoiceRequestContext) {
  const list = questionsOf(approval);
  if (context.field !== undefined)
    return list.find((q) => q.id === context.field);
  return (
    list.find(
      (q) =>
        !context.questions?.picks[q.id]?.length &&
        !context.questions?.texts[q.id]?.trim(),
    ) ?? list[0]
  );
}

function currentField(approval: Approval, context: VoiceRequestContext) {
  const fields = formOf(approval).schema?.properties ?? {};
  const name =
    context.field ??
    Object.keys(fields).find(
      (k) => (context.values?.[k] ?? fields[k]!.default) === undefined,
    ) ??
    Object.keys(fields)[0];
  return name !== undefined && Object.hasOwn(fields, name)
    ? { name, field: fields[name]! }
    : undefined;
}

/** Check before opening the recorder and again before interpreting its transcript. */
export function voiceRequestAvailable(
  approval: Approval,
  context: VoiceRequestContext = {},
) {
  if (approval.status !== "pending") return false;
  if (approval.kind === "question") {
    const question = currentQuestion(approval, context);
    return !!question && !question.secret;
  }
  if (approval.kind === "form" && formOf(approval).mode === "form") {
    const selected = currentField(approval, context);
    return selected
      ? !fieldSecret(selected.field)
      : context.field === undefined;
  }
  return true;
}

function questionReply(
  approval: Approval,
  said: string,
  context: VoiceRequestContext,
): VoiceRequestChoice | undefined {
  const question = currentQuestion(approval, context)!;
  const list = questionsOf(approval);
  const draft = questionDraft(list, context.questions);
  const submit = ["answer", "rispondi"].includes(words(said));
  if (!submit) {
    const chosen = selections(
      said,
      question.options.map(({ label }) => ({ label, value: label })),
      !!question.multiple,
    );
    if (!chosen && question.options.length && !question.other) return undefined;
    draft.picks = { ...draft.picks, [question.id]: chosen ?? [] };
    draft.texts = { ...draft.texts, [question.id]: chosen ? "" : said.trim() };
  }
  // Existing secret fields belong to the on-screen form, never to the voice draft or submission.
  for (const q of list) {
    if (q.secret) {
      draft.picks = { ...draft.picks };
      delete draft.picks[q.id];
      delete draft.texts[q.id];
    }
  }
  const next = { questions: draft };
  const answer = questionAnswer(list, draft.picks, draft.texts);
  if (typeof answer === "string")
    return submit ? undefined : { kind: "draft", draft: next };
  return { kind: "answer", answer, draft: next };
}

function spokenField(field: FormField, said: string) {
  if (field.type === "boolean") {
    if (["yes", "si", "true", "vero"].includes(words(said))) return true;
    if (["no", "false", "falso"].includes(words(said))) return false;
    return undefined;
  }
  const choices = fieldChoices(field);
  if (choices.length) {
    const chosen = selections(said, choices, field.type === "array");
    return field.type === "array" ? chosen : chosen?.[0];
  }
  if (field.type === "array") return undefined; // No chips offered by this field.
  if (field.type === "string") return said.trim();
  const number = Number(
    said
      .trim()
      .replace(",", ".")
      .replace(/(\d)\.$/, "$1"),
  );
  if (
    !Number.isFinite(number) ||
    (field.type === "integer" && !Number.isInteger(number)) ||
    (field.minimum !== undefined && number < field.minimum) ||
    (field.maximum !== undefined && number > field.maximum)
  )
    return undefined;
  return number;
}

function formReply(
  approval: Approval,
  said: string,
  context: VoiceRequestContext,
): VoiceRequestChoice | undefined {
  const form = formOf(approval);
  if (form.mode === "url")
    return ["done", "fatto"].includes(words(said))
      ? { kind: "answer", answer: { action: "accept" } }
      : undefined;
  const fields = form.schema?.properties ?? {};
  const values = Object.fromEntries(
    Object.entries(fields)
      .filter(
        ([name, f]) =>
          !fieldSecret(f) &&
          (context.values?.[name] ?? f.default) !== undefined,
      )
      .map(([name, f]) => [name, context.values?.[name] ?? f.default]),
  );
  const submit = ["send", "invia"].includes(words(said));
  if (!submit) {
    const selected = currentField(approval, context);
    if (!selected || fieldSecret(selected.field)) return undefined;
    const value = spokenField(selected.field, said);
    if (value === undefined) return undefined;
    values[selected.name] = value;
  }
  const draft = { values };
  const answer = formAnswer(form, values);
  if (
    typeof answer === "string" ||
    (!submit && Object.keys(fields).some((k) => values[k] === undefined))
  ) {
    return submit ? undefined : { kind: "draft", draft };
  }
  return { kind: "answer", answer, draft };
}

/** Interpret a final utterance against this pending request's actual choices. */
export function matchVoiceRequest(
  approval: Approval,
  said: string,
  context: VoiceRequestContext = {},
): VoiceRequestChoice | undefined {
  if (!said.trim() || !voiceRequestAvailable(approval, context))
    return undefined;
  if (approval.kind === "permission") return permission(approval, said);
  const spoken = words(said);
  const decline = ["decline", "rifiuta"].includes(spoken);
  const submit =
    approval.kind === "question" ? ["answer", "rispondi"] : ["send", "invia"];
  if (decline || submit.includes(spoken)) {
    const field = approval.kind === "form" && currentField(approval, context);
    const labels =
      approval.kind === "question"
        ? currentQuestion(approval, context)?.options
        : field
          ? fieldChoices(field.field)
          : [];
    if (labels?.some((option) => words(option.label) === spoken))
      return undefined;
  }
  if (decline)
    return {
      kind: "answer",
      answer:
        approval.kind === "form" ? { action: "decline" } : { declined: true },
    };
  return approval.kind === "question"
    ? questionReply(approval, said, context)
    : formReply(approval, said, context);
}

/** Deliver through the same methods as the visible buttons. Publish a draft before sending. */
export async function respondToVoiceRequest(
  chat: Pick<Chat, "decide" | "answer">,
  approval: Approval,
  said: string,
  context: VoiceRequestContext = {},
  keep?: (draft: VoiceRequestContext) => void,
) {
  const choice = matchVoiceRequest(approval, said, context);
  if (choice?.kind === "decision") {
    const { scope, reason } = choice;
    await chat.decide(approval.id, choice.decision, {
      ...(scope && { scope }),
      ...(reason && { reason }),
    });
  } else if (choice) {
    if (choice.draft) keep?.(choice.draft);
    if (choice.kind === "answer") await chat.answer(approval.id, choice.answer);
  }
  return choice;
}
