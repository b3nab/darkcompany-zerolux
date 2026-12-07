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

const kept = new Map<string, Unsent>();
let save: ((all: Unsent[]) => void) | undefined;
const heard = new Set<() => void>();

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
export function keepUnsentIn(saved: unknown, store: (all: Unsent[]) => void) {
  for (const unsent of Array.isArray(saved) ? saved : [])
    if (valid(unsent) && !kept.has(unsent.input.id))
      kept.set(unsent.input.id, {
        kernel: unsent.kernel,
        input: {
          ...unsent.input,
          status: "failed",
          error:
            unsent.input.status === "failed" && unsent.input.error
              ? unsent.input.error
              : "The kernel did not confirm this input.",
        },
      });
  save = store;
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
  save?.([...kept.values()]);
}

/** The kernel took it, or its person let it go. */
export function forgetUnsent(id: string) {
  if (kept.delete(id)) save?.([...kept.values()]);
}

/** Tells `hear` when what a client saved is read. */
export function onUnsent(hear: () => void) {
  heard.add(hear);
  return () => void heard.delete(hear);
}
