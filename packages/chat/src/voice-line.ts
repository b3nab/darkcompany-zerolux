import {
  answerDraftOf,
  forgetAnswerDraft,
  saveAnswerDraft,
} from "./answer-draft";
import { draftOf, saveDraft } from "./drafts";
import { forgetUnsent, noteUnsent } from "./unsent";
import { newId } from "./chat";
import type { QuestionDraft } from "./answer-draft";
import type { Approval, ChatSession, DiscoveredSession } from "./chat";
import type { Actor } from "./client";
import { errorMessage, kernelUrl } from "./client";
import { dictated, MicrophoneAccessBlocked, HOLD_MS } from "./voice";
import type { HeldRecordings, Recorder } from "./voice";
import type { RecordOf } from "./session-events";
import type { Harness } from "./client";
import type { Chat } from "./useChat";
import {
  defaultVoiceMode,
  voicePreferences,
  voiceQueue,
  voiceSessionKey,
} from "./voice-queue";
import type {
  DeviceStorage,
  VoiceMode,
  VoiceQueueItem,
  VoiceQueueState,
} from "./voice-queue";
import { VoicePreparationFailed } from "./voice-reader";
import type {
  VoiceReader,
  VoiceReading,
  VoiceReadingNow,
} from "./voice-reader";
import {
  REPLY_WINDOW_MS,
  sessionVoiceTurn,
  voiceDestination,
  voiceRoute,
} from "./voice-route";
import type {
  VoiceAddressBook,
  VoiceDestination,
  VoiceLineCommand,
} from "./voice-route";
import { createVoiceTalk } from "./voice-talk";
import {
  matchVoiceRequest,
  respondToVoiceRequest,
  voiceRequestAvailable,
} from "./voice-request";
import type { VoiceRequestContext } from "./voice-request";

/** A session the line can read from and speak to. */
export interface VoiceLineSession extends VoiceDestination {
  /** How it is announced: its agent's name and its title, or its title alone. */
  label: string;
  harness?: Harness;
  actorId?: string;
  summary?: string | null;
  /** The person's own session: its requests and ends are read by default. */
  own: boolean;
  /** Whether it can still say something: a stopped or archived one cannot. */
  live: boolean;
  /** The end of its record, as the kernel last told it. */
  end?: number;
  /** Where its box keeps unsent words: with it, or with its agent while the agent's page shows it. */
  draft?: string;
}

/** The session on the screen, and the box its page writes in when that is not its own. */
export interface ScreenRecord extends RecordOf {
  box?: string;
}

/**
 * The sessions as the line knows them, most recently active first: the workspace's, by their
 * agent's name and title, then the harnesses' own not yet in it, by their title.
 */
export function voiceLineSessions({
  sessions,
  outputs,
  actors,
  me,
  natives = [],
  screen,
}: {
  sessions: readonly ChatSession[];
  outputs: Pick<Chat, "outputs">["outputs"];
  actors: readonly (Pick<Actor, "id" | "name"> &
    Partial<Pick<Actor, "kind" | "owner_id">>)[];
  me?: string;
  natives?: readonly DiscoveredSession[];
  screen?: ScreenRecord;
}): VoiceLineSession[] {
  const active = (s: ChatSession) =>
    s.output_at ?? outputs[s.id]?.at ?? s.created_at;
  return [
    ...[...sessions]
      .sort((a, b) => active(b) - active(a))
      .map((s) => {
        const agent = actors.find((a) => a.id === s.actor_id)?.name;
        return {
          draft:
            (!screen?.native && screen?.sessionId === s.id && screen.box) ||
            s.id,
          sessionId: s.id,
          title: s.title,
          agent,
          label:
            [agent, s.title !== agent && s.title].filter(Boolean).join(" · ") ||
            "Untitled session",
          harness: s.harness,
          actorId: s.actor_id ?? undefined,
          summary: s.summary,
          own: s.owner_id === me,
          live: s.status !== "stopped" && !s.archived_at,
          end: outputs[s.id]?.end,
        };
      }),
    ...[...natives]
      .sort((a, b) => (b.last_activity_at ?? 0) - (a.last_activity_at ?? 0))
      .map((n) => ({
        sessionId: n.id,
        native: true,
        title: n.title,
        label: n.title || "Untitled session",
        harness: n.harness,
        own: false,
        live: true,
        draft: `native:${n.id}`,
        nativeIdentity: {
          harness: n.harness,
          native_session_id: n.native_session_id,
        },
      })),
  ];
}

/** What the line knows of the workspace now; given again whenever it changes. */
interface VoiceLineWorld {
  /** Most recently active first. */
  sessions: readonly VoiceLineSession[];
  approvals: readonly Approval[];
  /** The session on the screen. */
  screen?: RecordOf;
}

/** What became of the last thing said to the line. */
interface VoiceLineHeard {
  text: string;
  outcome: "sent" | "answered" | "kept" | "missed" | "command";
  /** The session it went to. */
  to?: VoiceDestination;
}

export interface VoiceLineState {
  on: boolean;
  handsFree: boolean;
  /** Silenced: nothing is read until the person speaks or resumes it. */
  quiet: boolean;
  phase: ReturnType<ReturnType<typeof createVoiceTalk>["getSnapshot"]>;
  /** Where words without a name go now. */
  target?: VoiceDestination;
  /** The request just read, answered by voice while it is asked. */
  request?: Approval;
  /** That request can be answered only on the screen. */
  requestOnScreen: boolean;
  queue: VoiceQueueState;
  /** What is read aloud now, by the line or by Listen; how far its voice is prepared, first. */
  reading?: VoiceReadingNow;
  heard?: VoiceLineHeard;
  /**
   * Words heard, shown before they go. Stopped, they wait in their session's box instead; an
   * `answer` to a request is dropped, kept nowhere.
   */
  sending?: { text: string; to?: VoiceDestination; answer?: boolean };
  /**
   * Words said to no session, kept until they are let go or put in the box of the session on
   * the screen, `to`, if there is one.
   */
  kept?: { text: string; to?: VoiceLineSession };
  /** What went wrong with the microphone or a reading. */
  error?: { message: string; microphoneBlocked?: boolean };
  /** A Listen that failed, by the text it was reading. */
  failed?: { session: string; key: string; error: unknown };
  /** Changes when a person's Read aloud choice is read or made. */
  choices: number;
}

/** What each kind of item in the queue is called. */
export const voiceQueueKindLabels: Record<VoiceQueueItem["kind"], string> = {
  request: "Request",
  error: "Failed",
  end: "Finished",
  text: "Message",
};

/** What the line does now, in a word, and the light beside it: the same in every app. */
export function voiceLineStatus(state: VoiceLineState): {
  label: string;
  tone: "human" | "agent" | "destructive" | "faint";
  /** It listens now. */
  live?: boolean;
} {
  const { phase, handsFree, heard, reading, quiet, error } = state;
  if (phase === "opening" || phase === "listening")
    return {
      label: handsFree ? "Hands-free" : "Listening",
      tone: "human",
      live: true,
    };
  if (phase === "transcribing") return { label: "Transcribing", tone: "human" };
  if (phase === "sending") return { label: "Sending", tone: "agent" };
  if (reading)
    return {
      label: reading.preparing ? "Preparing" : "Speaking",
      tone: "agent",
    };
  if (error) return { label: "Error", tone: "destructive" };
  if (quiet) return { label: "Quiet", tone: "faint" };
  if (heard)
    return {
      label: {
        sent: "Sent",
        answered: "Answered",
        kept: "Kept",
        missed: "Not sent",
        command: "Done",
      }[heard.outcome],
      tone: heard.outcome === "missed" ? "faint" : "agent",
    };
  return { label: handsFree ? "Hands-free" : "Ready", tone: "faint" };
}

const DOUBLE_TAP_MS = 400;
const sameRecord = (a: RecordOf, b?: RecordOf) =>
  !!b && a.sessionId === b.sessionId && !!a.native === !!b.native;

/**
 * The voice line: the one reader, queue and microphone of a client's connection to a
 * workspace. It follows the sessions whose Read aloud lets them speak while it is on, reads
 * them one at a time, and takes what the person says to the right session or request.
 * Create it once per workspace and person; close it when either changes.
 */
export function createVoiceLine({
  reader,
  recorder,
  chat,
  storage,
  workspace,
  person,
  locale,
  level,
  kernel,
  recognize,
  hold,
  now = Date.now,
  sampleEvery = 50,
  readFor = (text: string) => Math.min(5000, 1500 + 45 * text.length),
}: {
  reader: VoiceReader;
  recorder: Recorder;
  chat: Pick<Chat, "input" | "decide" | "answer">;
  /** Where Read aloud choices are kept on this device. */
  storage: DeviceStorage;
  workspace: string;
  person: string;
  /** The language the line speaks its own words in. */
  locale: string;
  /** How loud the microphone hears, from 0 to 1, for hands-free. */
  level: () => number;
  kernel?: string;
  recognize?: (audio: Blob, signal: AbortSignal) => Promise<string>;
  /**
   * Where a box's recordings wait, by the box's draft key: one the line could not turn into
   * text waits in the box of the session it was going to, and its words come there.
   */
  hold?: (box: string) => HeldRecordings;
  now?: () => number;
  sampleEvery?: number;
  /** How long words heard stay on screen before they go, to be read and stopped. */
  readFor?: (text: string) => number;
}) {
  const place = kernel ?? kernelUrl();
  const prefs = voicePreferences(storage, workspace, person);
  const draftKey = JSON.stringify(["voice", workspace, person]);
  const listeners = new Set<() => void>();
  let world: VoiceLineWorld = { sessions: [], approvals: [] };
  let latest: (() => VoiceLineWorld | undefined) | undefined;
  let on = false;
  let handsFree = false;
  let quiet = false;
  let heard: VoiceLineHeard | undefined;
  let error: VoiceLineState["error"];
  let failed: VoiceLineState["failed"];
  let choices = 0;
  let closed = false;
  // The person's own choices, by session, once read from storage; none read is none made.
  const chosen = new Map<string, VoiceMode | undefined>();
  // What the queue follows, and with what it was last asked to.
  const following = new Map<
    string,
    { record: RecordOf; asked: string; end?: number }
  >();
  // Requests the person put off: they stay on the screen, not on the line.
  const putOff = new Set<string>();
  // What was said for a form's fields, by request, while it is asked. Its schema does not say
  // which field is a secret, so nothing of it is written down, here as on the screen.
  const formValues = new Map<string, Record<string, unknown> | undefined>();
  // The last item the line began to read, for "repeat".
  let lastItem: VoiceQueueItem | undefined;
  // Speech began in this turn: what reads waits for it to end.
  let speaking = false;
  // Words heard, on screen before they go.
  let sending:
    | {
        text: string;
        to?: VoiceDestination;
        answer?: boolean;
        stop: () => void;
      }
    | undefined;

  const queue = voiceQueue(
    reader,
    (e) => {
      // A voice that could not be prepared keeps what it was to read, first, and the line
      // quiet until the person resumes it, when it is asked for again.
      if (e instanceof VoicePreparationFailed) {
        quiet = true;
        queue.pause();
      }
      fail(e);
    },
    now,
  );
  /** What reads is heard now: one waiting for its voice to be prepared says nothing yet. */
  const speaks = () => {
    const reading = reader.getSnapshot();
    return !!reading && !reading.preparing;
  };

  function fail(e: unknown) {
    error = {
      message: errorMessage(e),
      microphoneBlocked: e instanceof MicrophoneAccessBlocked || undefined,
    };
    emit();
  }

  function book(): VoiceAddressBook {
    return {
      sessions: world.sessions,
      screen: world.screen,
      lastRead: queue.getSnapshot().lastRead,
    };
  }

  /** The request the line read last or reads now, while it is still asked. */
  function requestOpen() {
    const { current, lastRead } = queue.getSnapshot();
    const id = current ? current.requestId : lastRead?.requestId;
    if (!id || putOff.has(id)) return undefined;
    return world.approvals.find((a) => a.id === id && a.status === "pending");
  }

  /**
   * What was said so far for a request: a question's answers wait with the request, as its
   * form keeps them; a form's values only with the line.
   */
  function requestContext(approval: Approval): VoiceRequestContext {
    if (approval.kind !== "question")
      return { values: formValues.get(approval.id) };
    const kept = answerDraftOf<QuestionDraft>(place, approval.id);
    return kept && typeof kept === "object" ? { questions: kept } : {};
  }

  function keepRequestDraft(approval: Approval, draft: VoiceRequestContext) {
    if (approval.kind === "question")
      saveAnswerDraft(place, approval.id, draft.questions);
    else formValues.set(approval.id, draft.values);
  }

  /**
   * A question's answer, shown before it goes, waits with the request as its form keeps it:
   * closing the app then finds it there, not sent. A secret answer is never in it, and a
   * form's values are never written. Gives back what lets it go, as stopped: what was kept
   * before comes back, unless the request's draft changed meanwhile.
   */
  function holdAnswer(
    approval: Approval,
    said: string,
    context: VoiceRequestContext,
  ) {
    const choice =
      approval.kind === "question"
        ? matchVoiceRequest(approval, said, context)
        : undefined;
    const draft = choice && "draft" in choice ? choice.draft : undefined;
    if (!draft) return () => {};
    const was = answerDraftOf<QuestionDraft>(place, approval.id);
    keepRequestDraft(approval, draft);
    const held = JSON.stringify(answerDraftOf(place, approval.id));
    return () => {
      if (JSON.stringify(answerDraftOf(place, approval.id)) !== held) return;
      if (was) saveAnswerDraft(place, approval.id, was);
      else forgetAnswerDraft(place, approval.id);
    };
  }

  function modeOf(session: RecordOf & { own?: boolean }): VoiceMode {
    const key = voiceSessionKey(session);
    if (!chosen.has(key)) {
      chosen.set(key, undefined);
      void prefs.get(session).then((mode) => {
        if (closed || mode === undefined || chosen.get(key) !== undefined)
          return;
        chosen.set(key, mode);
        choices++;
        sync();
      });
    }
    return (
      chosen.get(key) ??
      defaultVoiceMode(!!session.own, sameRecord(session, world.screen))
    );
  }

  /** The queue follows the sessions that may speak, while the line is on. */
  function sync() {
    const wanted = new Map<string, VoiceLineSession>();
    if (on)
      for (const session of world.sessions)
        if (session.live && modeOf(session) !== "off")
          wanted.set(voiceSessionKey(session), session);
    for (const [key, followed] of following)
      if (!wanted.has(key)) {
        following.delete(key);
        queue.remove(followed.record);
      }
    for (const [key, session] of wanted) {
      const mode = modeOf(session);
      const requests = world.approvals
        .filter((a) => a.session_id === session.sessionId)
        .map((a) => `${a.id}:${a.status}`);
      const target = {
        sessionId: session.sessionId,
        native: session.native,
        label: session.label,
        locale,
        actorId: session.actorId,
        summary: session.summary,
      };
      const asked = JSON.stringify({ target, mode, requests });
      const was = following.get(key);
      if (was?.asked !== asked) {
        following.set(key, { record: target, asked, end: was?.end });
        void queue.follow(target, mode, world.approvals).catch(fail);
      }
      const followed = following.get(key)!;
      if (session.end !== undefined && session.end !== followed.end) {
        followed.end = session.end;
        void queue.grow(session, session.end).catch(fail);
      }
    }
    emit();
  }

  let state: VoiceLineState;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function snapshot(): VoiceLineState {
    const request = requestOpen();
    const at = now();
    const lastRead = queue.getSnapshot().lastRead;
    // The reply window closing changes where words go: drawn again then.
    clearTimeout(expiry);
    if (lastRead && at - lastRead.at <= REPLY_WINDOW_MS && !closed)
      expiry = setTimeout(emit, REPLY_WINDOW_MS - (at - lastRead.at) + 1);
    return {
      on,
      handsFree,
      quiet,
      phase: talk.getSnapshot(),
      target: voiceDestination(book(), at),
      request,
      requestOnScreen:
        !!request && !voiceRequestAvailable(request, requestContext(request)),
      queue: queue.getSnapshot(),
      reading: reader.getSnapshot(),
      heard,
      sending: sending && {
        text: sending.text,
        to: sending.to,
        answer: sending.answer,
      },
      kept: keptNow(),
      error,
      failed,
      choices,
    };
  }

  /** Words said to no session, and the session on the screen they can go to. */
  function keptNow(): VoiceLineState["kept"] {
    const text = draftOf(draftKey);
    if (!text) return undefined;
    const to = world.sessions.find((s) => sameRecord(s, world.screen));
    return to ? { text, to } : { text };
  }

  /** Where a session's unsent words wait: its box; with no session, the line's own place. */
  const boxOf = (to?: VoiceDestination) =>
    (to && world.sessions.find((s) => sameRecord(s, to))?.draft) ??
    to?.sessionId ??
    draftKey;
  function emit() {
    state = snapshot();
    listeners.forEach((listen) => listen());
  }

  /**
   * Words that do not go: they wait in the box of the session they were going to. Said to a
   * form, they are dropped: its schema does not say which field is a secret.
   */
  function keep(text: string, to?: VoiceDestination, request?: Approval) {
    if (request?.kind === "form") {
      heard = { text, outcome: "missed" };
      return;
    }
    const box = boxOf(to);
    saveDraft(box, dictated(draftOf(box), text));
    heard = { text, outcome: "kept", to };
  }

  /**
   * Shows the words before they go: true once read, false when stopped first, when they are
   * kept. Words for a session are kept meanwhile as written and not yet taken: closing the app
   * before they go finds them there, not sent.
   */
  function shown(text: string, to?: VoiceDestination, request?: Approval) {
    const waiting = !request && to ? newId() : undefined;
    const end = to && world.sessions.find((s) => sameRecord(s, to))?.end;
    if (waiting && to)
      noteUnsent(place, {
        id: waiting,
        session_id: to.sessionId,
        ...(to.native
          ? { native: true, nativeIdentity: to.nativeIdentity }
          : {}),
        text,
        images: [],
        mode: "queue",
        after: end ?? 0,
        ...(end === undefined ? { unplaced: true } : {}),
        status: "failed",
      });
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        sending = undefined;
        if (waiting) forgetUnsent(waiting);
        resolve(true);
      }, readFor(text));
      sending = {
        text,
        to,
        answer: !!request,
        stop() {
          clearTimeout(timer);
          sending = undefined;
          if (waiting) forgetUnsent(waiting);
          // An answer stopped on its way is dropped, as its person chose.
          if (request) heard = { text, outcome: "missed" };
          else keep(text, to);
          resolve(false);
        },
      };
      emit();
    });
  }

  function command(said: string, name: VoiceLineCommand) {
    heard = { text: said, outcome: "command" };
    switch (name) {
      case "next":
      case "skip":
      case "later": {
        const request = requestOpen();
        if (request) putOff.add(request.id);
        queue.skip();
        break;
      }
      case "stop":
        silence();
        break;
      case "repeat":
        if (lastItem)
          void reader
            .read({ ...lastItem, key: `${lastItem.key}:again:${now()}` })
            .catch(fail);
        break;
      case "waiting": {
        const count = queue.getSnapshot().waiting.length;
        const italian = /^it(?:$|[-_])/i.test(locale);
        void reader
          .read({
            session: "line",
            key: `waiting:${now()}`,
            locale,
            text: italian ? `${count} in coda.` : `${count} waiting.`,
          })
          .catch(fail);
        break;
      }
      case "stopListening":
        setOn(false);
        break;
    }
    emit();
  }

  function take(next: VoiceLineWorld) {
    world = next;
    const asked = (id: string) =>
      world.approvals.some((a) => a.id === id && a.status === "pending");
    for (const id of putOff) if (!asked(id)) putOff.delete(id);
    for (const id of formValues.keys()) if (!asked(id)) formValues.delete(id);
    sync();
  }

  /** What the person says, bound at the start of speech to where it goes. */
  function begin(mode: "hold" | "hands-free") {
    if (mode === "hands-free" && speaks()) return undefined;
    const at = now();
    // Off, the line was not told of each session's words: who spoke last is asked for now.
    const current = latest?.();
    if (current) take(current);
    const fixed = book();
    const request = requestOpen();
    if (request) {
      const context = requestContext(request);
      if (!voiceRequestAvailable(request, context)) {
        emit();
        return undefined;
      }
      return async (said: string, stopped?: boolean) => {
        // A name said first speaks to that session instead of the request.
        const named = voiceRoute(said, { sessions: fixed.sessions }, at);
        if (
          named.kind === "input" &&
          named.target.sessionId !== request.session_id
        )
          return deliver(said, fixed, at, stopped);
        const asker = fixed.sessions.find(
          (s) => s.sessionId === request.session_id,
        );
        // An answer stopped on its way is dropped, as its person chose.
        if (stopped) {
          heard = { text: said, outcome: "missed" };
          return emit();
        }
        const held = holdAnswer(request, said, context);
        if (!(await shown(said, asker, request))) {
          held();
          return emit();
        }
        const current = world.approvals.find(
          (a) => a.id === request.id && a.status === "pending",
        );
        const choice =
          current &&
          (await respondToVoiceRequest(chat, current, said, context, (d) =>
            keepRequestDraft(current, d),
          ));
        if (choice) {
          heard = {
            text: said,
            outcome: choice.kind === "draft" ? "kept" : "answered",
            to: asker,
          };
          return emit();
        }
        const route = voiceRoute(said, fixed, at);
        if (route.kind === "line") return command(said, route.command);
        // Not a decision, nor an answer: the words wait in the asking session's box.
        keep(said, asker, current ?? request);
        emit();
      };
    }
    const going = (said: string, stopped?: boolean) =>
      deliver(said, fixed, at, stopped);
    const to = voiceDestination(fixed, at);
    const box =
      (to && world.sessions.find((s) => sameRecord(s, to))?.draft) ?? draftKey;
    return Object.assign(going, {
      hold: hold && ((audio: Blob) => hold(box).keep(audio)),
    });
  }

  async function deliver(
    said: string,
    fixed: VoiceAddressBook,
    at: number,
    stopped?: boolean,
  ) {
    const route = voiceRoute(said, fixed, at);
    if (stopped) {
      // The line stopped while they were heard: words for a session wait in its box; a
      // command, said to a line now off, does nothing.
      if (route.kind === "input") keep(route.text, route.target);
      else if (route.kind === "unaddressed") keep(route.text);
      return emit();
    }
    if (route.kind === "line") return command(said, route.command);
    if (route.kind === "input" && !(await shown(route.text, route.target)))
      return emit();
    await sessionVoiceTurn(
      fixed,
      chat,
      { draftKey, command: (name) => command(said, name) },
      at,
    )(said);
    if (route.kind === "input")
      heard = { text: route.text, outcome: "sent", to: route.target };
    else if (route.kind === "unaddressed")
      heard = { text: route.text, outcome: "kept" };
    emit();
  }

  const talk = createVoiceTalk({
    recorder,
    kernel,
    recognize,
    now,
    begin(mode) {
      const deliver = begin(mode);
      if (deliver) {
        heard = undefined;
        error = undefined;
      }
      return deliver;
    },
    interrupt() {
      speaking = true;
      queue.pause();
      reader.stop();
    },
  });

  /** Hands-free listens between readings: armed whenever nothing reads and nothing listens. */
  function arm() {
    if (
      !on ||
      !handsFree ||
      quiet ||
      closed ||
      talk.getSnapshot() !== "idle" ||
      speaks()
    )
      return;
    talk.start("hands-free").catch(fail);
  }

  let sampler: ReturnType<typeof setInterval> | undefined;
  function sampling() {
    clearInterval(sampler);
    sampler = undefined;
    if (handsFree && on)
      sampler = setInterval(() => void talk.sample(level()), sampleEvery);
  }

  const offTalk = talk.subscribe(() => {
    if (talk.getSnapshot() === "idle") {
      speaking = false;
      if (!quiet) queue.resume();
      queueMicrotask(arm);
    }
    emit();
  });
  const offReader = reader.subscribe(() => {
    const reading = reader.getSnapshot();
    const { current } = queue.getSnapshot();
    if (reading && current?.key === reading.key) lastItem = current;
    // Something began to speak while hands-free waited for speech: the microphone gives way.
    if (
      speaks() &&
      handsFree &&
      !speaking &&
      ["opening", "listening"].includes(talk.getSnapshot())
    )
      void talk.cancel();
    if (!speaks()) queueMicrotask(arm);
    emit();
  });
  const offQueue = queue.subscribe(emit);

  function setOn(next: boolean) {
    if (closed || next === on) return;
    on = next;
    quiet = false;
    if (!on) {
      sending?.stop();
      handsFree = false;
      heard = undefined;
      error = undefined;
      void talk.stop();
      if (queue.getSnapshot().current) reader.stop();
    }
    queue.resume();
    sampling();
    sync();
  }

  /** Stops what is read and heard now; the line stays quiet until spoken to. */
  function silence() {
    const busy =
      !!reader.getSnapshot() ||
      talk.getSnapshot() !== "idle" ||
      !!queue.getSnapshot().current ||
      !!sending;
    sending?.stop();
    quiet = true;
    handsFree = false;
    sampling();
    queue.pause();
    reader.stop();
    // Stopped while speaking, what is heard is dropped, as its person chose; words said
    // before, being turned into text, are kept.
    void (talk.getSnapshot() === "transcribing" ? talk.stop() : talk.cancel());
    emit();
    return busy;
  }

  function setHandsFree(next: boolean) {
    if (next) setOn(true);
    handsFree = next;
    quiet = false;
    sampling();
    if (next) {
      queue.resume();
      arm();
    } else void talk.stop();
    emit();
  }

  // The talk key: held, it speaks; tapped twice, hands-free turns on or off.
  let pressedAt: number | undefined;
  let tapEnded = -Infinity;
  let toggled = false;
  function press() {
    const at = now();
    pressedAt = at;
    toggled = at - tapEnded <= DOUBLE_TAP_MS;
    if (toggled) {
      tapEnded = -Infinity;
      return setHandsFree(!handsFree);
    }
    setOn(true);
    quiet = false;
    if (handsFree) {
      // Speaking over the line: what reads stops at once.
      speaking = true;
      queue.pause();
      reader.stop();
      return emit();
    }
    talk.start("hold").catch(fail);
  }
  function release() {
    if (pressedAt === undefined) return;
    const at = now();
    const tap = at - pressedAt < HOLD_MS;
    pressedAt = undefined;
    if (toggled) return void (toggled = false);
    if (tap) {
      tapEnded = at;
      if (!handsFree) void talk.cancel();
      else {
        speaking = false;
        queue.resume();
      }
      return;
    }
    talk.finish().catch(fail);
  }

  state = snapshot();
  return {
    /** The language the line reads its own words and Listen in. */
    locale,
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** The workspace as it is now: its sessions, requests and the session on the screen. */
    update: take,
    /** Where the workspace is read from when speech begins, for what `update` was not told. */
    follow(read: typeof latest) {
      latest = read;
    },
    /** A session as the line knows it, by its record or its reading's key. */
    session(of: RecordOf | string) {
      const key = typeof of === "string" ? of : voiceSessionKey(of);
      return world.sessions.find((s) => voiceSessionKey(s) === key);
    },
    /** How a session is announced, by its record or its reading's key. */
    label(of: RecordOf | string) {
      const key = typeof of === "string" ? of : voiceSessionKey(of);
      return world.sessions.find((s) => voiceSessionKey(s) === key)?.label;
    },
    /** What a session's Read aloud is: the person's choice, or its default. */
    mode: (session: RecordOf & { own?: boolean }) => modeOf(session),
    /** A person's Read aloud choice, kept on this device. */
    async setMode(session: RecordOf, mode: VoiceMode) {
      chosen.set(voiceSessionKey(session), mode);
      choices++;
      sync();
      await prefs.set(session, mode);
    },
    setOn,
    toggle: () => setOn(!on),
    setHandsFree,
    silence,
    /** Reads again after a silence. */
    resume() {
      quiet = false;
      queue.resume();
      arm();
      emit();
    },
    skip() {
      const request = requestOpen();
      if (request) putOff.add(request.id);
      queue.skip();
      emit();
    },
    press,
    release,
    /** One utterance with two taps, independent of hold and double-tap timings. */
    tapTalk() {
      if (handsFree) return;
      if (talk.getSnapshot() === "idle") {
        setOn(true);
        quiet = false;
        talk.start("hold").catch(fail);
      } else talk.finish().catch(fail);
    },
    /** Leaving the talk controls ends an unfinished recording without sending it. */
    leaveTalk() {
      if (
        !handsFree &&
        (talk.getSnapshot() === "listening" || talk.getSnapshot() === "opening")
      )
        talk.stop().catch(fail);
    },
    /** Listen on a text: read it now, or stop it while it reads. */
    listen(item: VoiceReading) {
      const reading = reader.getSnapshot();
      if (reading?.session === item.session && reading.key === item.key)
        return reader.stop();
      failed = undefined;
      reader.read(item).catch((e) => {
        failed = { session: item.session, key: item.key, error: e };
        emit();
      });
    },
    dismiss() {
      error = undefined;
      emit();
    },
    /** Words said to no session go into the box of the session on the screen, if any. */
    placeKept() {
      const kept = keptNow();
      if (!kept?.to) return;
      const box = boxOf(kept.to);
      saveDraft(box, dictated(draftOf(box), kept.text));
      saveDraft(draftKey, "");
      emit();
    },
    /** Words said to no session are let go. */
    discardKept() {
      saveDraft(draftKey, "");
      emit();
    },
    close() {
      if (closed) return;
      closed = true;
      on = false;
      clearInterval(sampler);
      clearTimeout(expiry);
      offTalk();
      offReader();
      offQueue();
      queue.close();
      reader.stop();
      void talk.stop();
      listeners.clear();
    },
  };
}

export type VoiceLine = ReturnType<typeof createVoiceLine>;
