import type { Approval } from "./chat";
import { fieldChoices, formOf, questionsOf } from "./requests";
import { errorShown, sessionBlocks, sessionReader } from "./session-events";
import type { RecordOf, SessionEvent } from "./session-events";
import { speechSentences } from "./voice-reader";
import type { VoiceReader, VoiceReading } from "./voice-reader";

export type VoiceMode = "off" | "requests_and_ends" | "everything";
/** What a session's Read aloud choices are called, from the most read. */
export const voiceModeLabels: Record<VoiceMode, string> = {
  everything: "Everything",
  requests_and_ends: "Requests and ends",
  off: "Off",
};
export const defaultVoiceMode = (own: boolean, shown: boolean): VoiceMode =>
  shown ? "everything" : own ? "requests_and_ends" : "off";

export const voiceSessionKey = (record: RecordOf) =>
  `${record.native ? "native" : "session"}:${record.sessionId}`;

export interface DeviceStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
}

/** One device's overrides for a person and workspace, in web storage or AsyncStorage. */
export function voicePreferences(
  storage: DeviceStorage,
  workspace: string,
  person: string,
) {
  const key = (record: RecordOf) =>
    `zerolux.voice.${JSON.stringify([workspace, person, voiceSessionKey(record)])}`;
  async function get(record: RecordOf): Promise<VoiceMode | undefined>;
  async function get(record: RecordOf, fallback: VoiceMode): Promise<VoiceMode>;
  /** The person's choice for the session; without one, the fallback, if given. */
  async function get(record: RecordOf, fallback?: VoiceMode) {
    const mode = await storage.getItem(key(record));
    return mode === "off" ||
      mode === "requests_and_ends" ||
      mode === "everything"
      ? mode
      : fallback;
  }
  return {
    get,
    async set(record: RecordOf, mode: VoiceMode) {
      await storage.setItem(key(record), mode);
    },
  };
}

export interface VoiceFollow extends RecordOf {
  /** The agent's name and the session title, or just the title of a session without an agent. */
  label: string;
  actorId?: string;
  locale: string;
  summary?: string | null;
}

function requestSpeech(request: Approval, italian: boolean) {
  const screen = italian ? "Rispondi sullo schermo." : "Answer on screen.";
  if (request.kind === "question") {
    const questions = questionsOf(request);
    if (questions.some((q) => q.secret)) return screen;
    return (
      questions
        .map((q) => [q.question, ...q.options.map((o) => o.label)].join(" "))
        .join(" ") || request.summary
    );
  }
  if (request.kind === "form") {
    const form = formOf(request);
    if (form.mode === "url") return [form.message, screen].join(" ");
    const fields = Object.entries(form.schema?.properties ?? {}).map(
      ([name, field]) =>
        [field.title ?? name, ...fieldChoices(field).map((o) => o.label)].join(
          " ",
        ),
    );
    return [form.message || request.summary, ...fields].join(" ");
  }
  return request.summary;
}

type QueueKind = "request" | "error" | "end" | "text";
const priority: Record<QueueKind, number> = {
  request: 0,
  error: 1,
  end: 2,
  text: 3,
};
export interface VoiceQueueItem extends VoiceReading {
  kind: QueueKind;
  /** What it is about, to be seen: what a request asks, what ended, what failed, what was said. */
  about: string;
  record: RecordOf;
  /** Present for a request, so replies can bind to exactly what was read. */
  requestId?: string;
}
interface Followed {
  target: VoiceFollow;
  mode: VoiceMode;
  seenRequests: Set<string>;
  lastText?: string;
  failed: boolean;
  events: ReturnType<typeof sessionReader>;
  poll?: ReturnType<typeof setInterval>;
}
export interface VoiceQueueState {
  paused: boolean;
  current?: VoiceQueueItem;
  /** In arrival order. Only each session's first waiting item competes for the next turn. */
  waiting: readonly VoiceQueueItem[];
  lastRead?: {
    record: RecordOf;
    session: string;
    key: string;
    at: number;
    requestId?: string;
  };
}

/** One queue for the client, sharing its reader with manual Listen. Close it on sign-out. */
export function voiceQueue(
  reader: VoiceReader,
  onError: (error: unknown, record: RecordOf) => void,
  now = Date.now,
) {
  const followed = new Map<string, Followed>();
  const listeners = new Set<() => void>();
  let state: VoiceQueueState = { paused: false, waiting: [] };
  let closed = false;
  // The item a microphone pause put back first, until it is read again.
  let interrupted: VoiceQueueItem | undefined;
  const change = (patch: Partial<VoiceQueueState>) => {
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
  };

  const current = () => state.current;
  async function playNext() {
    if (
      closed ||
      state.paused ||
      current() ||
      reader.getSnapshot() ||
      !state.waiting.length
    )
      return;
    const visited = new Set<string>();
    let next = state.waiting[0]!;
    for (const item of state.waiting) {
      if (visited.has(item.session)) continue;
      visited.add(item.session);
      if (priority[item.kind] < priority[next.kind]) next = item;
    }
    const target = followed.get(next.session)!.target;
    const text =
      state.lastRead?.session === next.session
        ? next.text
        : `${target.label}.\n${next.text}`;
    change({ current: next, waiting: state.waiting.filter((i) => i !== next) });
    // A listener can skip or remove the item before speech starts.
    if (current() !== next) return;
    try {
      const done = await reader.read({ ...next, text });
      if (done && current() === next) {
        const { session, record, key, requestId } = next;
        change({ lastRead: { session, record, key, requestId, at: now() } });
      }
    } catch (error) {
      if (current() === next) onError(error, next.record);
    } finally {
      if (current() === next) change({ current: undefined });
      schedule();
    }
  }
  let scheduled = false;
  function schedule() {
    if (closed || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      void playNext();
    });
  }
  const unsubscribe = reader.subscribe(schedule);
  function skip() {
    const current = state.current;
    if (!current) {
      // Paused for the microphone: what was being read is the one put back first.
      const back = interrupted;
      interrupted = undefined;
      if (state.paused && back && state.waiting.includes(back))
        change({ waiting: state.waiting.filter((i) => i !== back) });
      return;
    }
    const active = reader.getSnapshot();
    if (active?.session === current.session && active.key === current.key)
      reader.stop();
    change({ current: undefined });
    schedule();
  }
  function discard(matches: (item: VoiceQueueItem) => boolean) {
    const waiting = state.waiting.filter((i) => !matches(i));
    if (waiting.length !== state.waiting.length) change({ waiting });
    if (state.current && matches(state.current)) skip();
  }
  function remove(record: RecordOf) {
    const id = voiceSessionKey(record);
    const f = followed.get(id);
    if (!f) return;
    followed.delete(id);
    clearInterval(f.poll);
    f.events.close();
    discard((i) => i.session === id);
    if (state.lastRead?.session === id) change({ lastRead: undefined });
  }

  function item(
    f: Followed,
    kind: QueueKind,
    key: string,
    text: string,
    about = text,
  ): VoiceQueueItem {
    const { locale, actorId } = f.target;
    return {
      record: f.target,
      session: voiceSessionKey(f.target),
      locale,
      actorId,
      kind,
      key,
      text,
      about,
    };
  }
  function enqueue(items: VoiceQueueItem[]) {
    if (!items.length) return;
    change({ waiting: [...state.waiting, ...items] });
    schedule();
  }
  function append(f: Followed, events: SessionEvent[]) {
    const work: VoiceQueueItem[] = [];
    const italian = /^it(?:$|[-_])/i.test(f.target.locale);
    // Rewinds inside an append-only record invalidate even items waiting from earlier pages.
    for (const event of events)
      if (event.type === "input_edited") {
        discard(
          (i) =>
            i.session === voiceSessionKey(f.target) &&
            i.kind !== "request" &&
            Number.parseInt(i.key, 10) >= event.before,
        );
        f.lastText = undefined;
        f.failed = false;
      }
    for (const block of sessionBlocks(events)) {
      switch (block.kind) {
        case "input":
          f.lastText = undefined;
          f.failed = false;
          break;
        case "text":
          f.lastText = block.text;
          if (f.mode === "everything")
            work.push(
              item(
                f,
                "text",
                block.key,
                block.text,
                speechSentences(block.text, f.target.locale)[0] ?? "",
              ),
            );
          break;
        case "error":
          f.failed = true;
          work.push(item(f, "error", block.key, errorShown(block).summary));
          break;
        case "turn": {
          if (block.status === "error") {
            if (!f.failed)
              work.push(
                item(
                  f,
                  "error",
                  block.key,
                  italian ? "Errore." : "Failed.",
                  f.target.summary ?? "",
                ),
              );
          } else {
            const finished =
              block.status === "interrupted"
                ? italian
                  ? "Interrotto."
                  : "Interrupted."
                : italian
                  ? "Completato."
                  : "Finished.";
            const prose =
              f.mode === "requests_and_ends" && f.lastText
                ? speechSentences(f.lastText, f.target.locale)[0]
                : undefined;
            // Accept the kernel's excerpt only if it comes from this turn's spoken prose.
            // A later tool step or flattened code may also appear as a session summary.
            const summary = f.target.summary;
            const excerpt =
              summary && prose?.startsWith(summary.replace(/…$/, ""))
                ? summary
                : prose;
            work.push(
              item(
                f,
                "end",
                block.key,
                excerpt ? `${finished} ${excerpt}` : finished,
                excerpt ??
                  (summary ||
                    (f.lastText &&
                      speechSentences(f.lastText, f.target.locale)[0]) ||
                    ""),
              ),
            );
          }
          f.lastText = undefined;
          f.failed = false;
          break;
        }
      }
    }
    enqueue(work);
  }

  return {
    /** First call takes the current tail and pending requests as the baseline. Call again on changes. */
    async follow(
      target: VoiceFollow,
      mode: VoiceMode,
      approvals: readonly Approval[],
    ) {
      if (closed) return;
      if (mode === "off") return remove(target);
      const id = voiceSessionKey(target);
      const pending = target.native
        ? []
        : approvals.filter(
            (a) => a.session_id === target.sessionId && a.status === "pending",
          );
      const requests = new Set(pending.map((a) => a.id));
      const existing = followed.get(id);
      if (existing) {
        existing.target = target;
        existing.mode = mode;
        discard(
          (i) =>
            i.session === id &&
            ((i.kind === "text" && mode !== "everything") ||
              (i.requestId !== undefined && !requests.has(i.requestId))),
        );
        const fresh = pending
          .filter((a) => !existing.seenRequests.has(a.id))
          .sort((a, b) => a.created_at - b.created_at);
        for (const a of fresh) existing.seenRequests.add(a.id);
        enqueue(
          fresh.map((a) => ({
            ...item(
              existing,
              "request",
              `request:${a.id}`,
              requestSpeech(a, /^it(?:$|[-_])/i.test(target.locale)),
              a.summary ||
                requestSpeech(a, /^it(?:$|[-_])/i.test(target.locale)),
            ),
            requestId: a.id,
          })),
        );
        return;
      }
      const events = sessionReader(
        target.sessionId,
        undefined,
        (record) => {
          if (record.error) onError(new Error(record.error), target);
        },
        undefined,
        target.native,
        {
          append: (events) => append(f, events),
          reset: () => {
            discard((i) => i.session === id && i.kind !== "request");
            if (state.lastRead?.session === id && !state.lastRead.requestId)
              change({ lastRead: undefined });
            f.lastText = undefined;
            f.failed = false;
          },
        },
      );
      const f: Followed = {
        target,
        mode,
        seenRequests: requests,
        events,
        failed: false,
      };
      followed.set(id, f);
      if (target.native) {
        let polling = false;
        f.poll = setInterval(() => {
          if (polling) return;
          polling = true;
          void events.grow(Number.MAX_SAFE_INTEGER).finally(() => {
            polling = false;
          });
        }, 3000);
      }
      await events.earlier();
    },
    /** Forward the kernel's session.output end. Reconnection and rewind also reach the tail reader. */
    async grow(record: RecordOf, end: number) {
      await followed.get(voiceSessionKey(record))?.events.grow(end);
    },
    getSnapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    skip,
    /** Suspend speech for microphone input. The interrupted item keeps its place in its session. */
    pause() {
      if (state.paused) return;
      const current = state.current;
      interrupted = current && { ...current };
      change({
        paused: true,
        waiting: interrupted ? [interrupted, ...state.waiting] : state.waiting,
      });
      skip();
    },
    resume() {
      interrupted = undefined;
      change({ paused: false });
      schedule();
    },
    remove,
    close() {
      closed = true;
      unsubscribe();
      for (const f of followed.values()) remove(f.target);
      listeners.clear();
    },
  };
}
