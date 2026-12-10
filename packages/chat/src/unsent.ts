import type { Outgoing } from "./chat";
import type { SentInput } from "./inputs";

/**
 * What a person wrote to a session that its kernel did not take: not answered, as when the
 * kernel is away, or refused. It is kept by the client until the kernel takes it or its
 * person lets it go, and a client can keep it across restarts with `keepUnsentIn`, with its
 * images: closing the app loses nothing of it.
 */
export interface Unsent {
  /** The kernel it was written to. */
  kernel: string;
  input: SentInput;
}

/**
 * A chat message its kernel has not received yet. Sent again with the same id, it is never
 * there twice: it goes by itself as soon as the kernel answers, after a restart too.
 */
export interface UnsentMessage {
  kernel: string;
  message: Outgoing;
}

const kept = new Map<string, Unsent>();
const messages = new Map<string, UnsentMessage>();
const all = () => [...kept.values(), ...messages.values()];
let save: ((all: (Unsent | UnsentMessage)[]) => void) | undefined;
const heard = new Set<() => void>();
// A client keeps them through its own closing, and its last write went through.
let written = false;

/**
 * Whether what a kernel did not take is kept through a restart of the app: then closing
 * the app loses nothing of it, and nothing of it holds the app open.
 */
export const unsentKept = () => written;

/** A client that learns late whether its last write went through says so. */
export function unsentWritten(through: boolean) {
  written = through && !!save;
}

const message = (value: unknown): value is UnsentMessage => {
  const unsent = value as Partial<UnsentMessage> | null;
  const sent = unsent?.message as Partial<Outgoing> | undefined;
  return (
    typeof unsent?.kernel === "string" &&
    typeof sent?.id === "string" &&
    typeof sent.conversation_id === "string" &&
    typeof sent.text === "string"
  );
};

const valid = (value: unknown): value is Unsent => {
  const unsent = value as Partial<Unsent> | null;
  const input = unsent?.input as Partial<SentInput> | undefined;
  return (
    typeof unsent?.kernel === "string" &&
    typeof input?.id === "string" &&
    typeof input.session_id === "string" &&
    typeof input.text === "string" &&
    Array.isArray(input.images)
  );
};

/**
 * Starts from what a client saved, and saves every change through `store`. What was on its
 * way when the app closed was never confirmed: it shows as not sent, to send again or let
 * go. A client that reads its storage late calls this late: whoever shows them hears.
 */
export function keepUnsentIn(
  saved: unknown,
  store?: (all: (Unsent | UnsentMessage)[]) => void,
) {
  for (const unsent of Array.isArray(saved) ? saved : [])
    if (message(unsent)) {
      if (!messages.has(unsent.message.id))
        messages.set(unsent.message.id, unsent);
    } else if (valid(unsent) && !kept.has(unsent.input.id))
      kept.set(unsent.input.id, {
        kernel: unsent.kernel,
        input: {
          ...unsent.input,
          status: "failed",
          error:
            unsent.input.status === "failed" && unsent.input.error
              ? unsent.input.error
              : "The kernel did not confirm this input.",
          // Never confirmed, it may have reached its kernel.
          lost: unsent.input.status !== "failed" || !!unsent.input.lost,
        },
      });
  // A write that fails says so: until one goes through again, nothing is kept.
  save =
    store &&
    ((all) => {
      try {
        store(all);
        written = true;
      } catch {
        written = false;
      }
    });
  written = !!store;
  for (const hear of heard) hear();
}

/** What a kernel did not take, oldest first. */
export const unsentFor = (kernel: string) =>
  [...kept.values()]
    .filter((unsent) => unsent.kernel === kernel)
    .map((unsent) => unsent.input);

/** An input on its way to a kernel, or one it did not take: kept until it does. */
export function noteUnsent(kernel: string, input: SentInput) {
  kept.set(input.id, { kernel, input });
  save?.(all());
}

/** The kernel took it, or its person let it go. */
export function forgetUnsent(id: string) {
  if (kept.delete(id)) save?.(all());
}

/** The chat messages a kernel has not received, oldest first. */
export const unsentMessagesFor = (kernel: string) =>
  [...messages.values()]
    .filter((unsent) => unsent.kernel === kernel)
    .map((unsent) => unsent.message);

/** All the chat messages a kernel has not received now: those kept for it are these. */
export function keepUnsentMessages(kernel: string, waiting: Outgoing[]) {
  const ids = new Set(waiting.map((one) => one.id));
  let changed = false;
  for (const [id, unsent] of messages)
    if (unsent.kernel === kernel && !ids.has(id))
      changed = messages.delete(id) || changed;
  for (const one of waiting)
    if (!messages.has(one.id)) {
      messages.set(one.id, { kernel, message: one });
      changed = true;
    }
  if (changed) save?.(all());
}

/** Tells `hear` when what a client saved is read. */
export function onUnsent(hear: () => void) {
  heard.add(hear);
  return () => void heard.delete(hear);
}
