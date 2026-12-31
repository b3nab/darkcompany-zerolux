import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, errorMessage, kernelUrl, request } from "./client";
import type { Actor } from "./client";
import {
  PAGE,
  freshness,
  mergeConversation,
  mergeMessages,
  newId,
  outbox,
  pageBefore,
  refreshesSessions,
} from "./chat";
import type {
  Approval,
  ApprovalScope,
  ChatEvent,
  ChatSession,
  Conversation,
  Discovery,
  FormAnswer,
  NewMember,
  Message,
  InputImage,
  InputMode,
  MessagePage,
  NewSession,
  FilesRewind,
  SessionFork,
  SessionShare,
  Outgoing,
  QuestionAnswer,
} from "./chat";
import { liveNotice, liveResync, resetStream } from "./live";
import type { LiveRead } from "./live";
import { connectRealtime } from "./realtime";
import type { RealtimeStatus } from "./realtime";
import { extensionsNotice } from "./extensions";
import { unseenInputs } from "./inputs";
import { isLooking, readPositions, whenLooking } from "./reading";
import type { NativeIdentity, SentInput } from "./inputs";
import type { QueuedInput } from "./live";
import type { RecordOf, SessionBlock } from "./session-events";
import { backgroundNotice, backgroundResync } from "./background";
import { uiNotice, uiResync } from "./extension-ui";
import { terminalNotice, terminalResync } from "./terminals";
import { recordEdited, recordsResync } from "./session-events";
import { accountsNotice } from "./accounts";
import { hostsNotice } from "./hosts";
import {
  clearQueue,
  editQueued,
  noteQueued,
  queueNotice,
  queueResync,
  readQueue,
  removeQueued,
  reorderQueue,
  sendQueued,
} from "./queue";
import type { QueueItem } from "./queue";
import { threadsNotice } from "./agent-thread";
import { forgetAnswerDraft, keepAnswerDraftsOf } from "./answer-draft";
import { draftsKept, returnToDraft } from "./drafts";
import {
  forgetUnsent,
  keepUnsentMessages,
  noteUnsent,
  onUnsent,
  unsentFor,
  unsentKept,
  unsentMessagesFor,
} from "./unsent";
import { networkNotice } from "./network";
import { harnessNotice, harnessResync } from "./harness-state";
import { meetingsNotice } from "./meetings";
import { homeNotice } from "./home";
import { shiftNotice } from "./shift";

/** No messages: the same list each time, so nothing is drawn again for it. */
const none: Message[] = [];

/** Chat state for the owner: LiveKit events say what to refetch from the kernel. */
export function useChat(enabled: boolean, kernel = kernelUrl()) {
  // Bound for its whole life: what waits for one kernel never goes to another.
  const [server] = useState(kernel);
  const api = <T>(path: string, body?: unknown) =>
    request<T>(server, path, body);
  const patch = <T>(path: string, body: unknown) =>
    request<T>(server, path, body, undefined, "PATCH");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  // Keep the outcome across refreshes, never a copy of the person's answers.
  const [attempts, setAttempts] = useState<
    Record<string, Approval["submission"]>
  >({});
  const requests = useMemo(
    () =>
      approvals.map((a) => {
        const submission = attempts[a.id];
        return submission && (submission === "resent" || a.status === "pending")
          ? { ...a, submission }
          : a;
      }),
    [approvals, attempts],
  );
  const [openId, setOpenId] = useState<string>();
  // What is loaded of each chat shown now, by chat.
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const messagesOf = useCallback(
    (id: string) => messages[id] ?? none,
    [messages],
  );
  const [realtime, setRealtime] = useState<RealtimeStatus>("connecting");
  // The kernel whose sessions and chats were read: until then having none says nothing.
  const [knownOf, setKnownOf] = useState<string>();
  // Where each session's native record ends, and when its last step was written, as the kernel says.
  const [outputs, setOutputs] = useState<
    Record<string, { end: number; at?: number }>
  >({});
  // A composer can stay mounted while its session writes. Its send always
  // starts after the latest known record, even from a previously drawn menu.
  const ends = useRef(outputs);
  ends.current = outputs;
  /** What was last told of how each session's record ends, in the order it was. */
  const tails = useRef({
    count: 0,
    of: new Map<string, { at: number; tail: Partial<ChatSession> }>(),
  });
  const [error, setError] = useState("");
  // The chats shown now: the one selected, and any other a view follows beside it, each as
  // far as it is loaded. Only these are read as they change.
  const open = useRef<string>(undefined);
  const followed = useRef(new Map<string, number>());
  // The sessions as last listed, each with its state.
  const listed = useRef("");
  const loaded = useRef(new Map<string, Message[]>());
  const shows = (id: string) => open.current === id || followed.current.has(id);
  /** Keeps a chat's messages from when it comes into view, empty, until nothing shows it. */
  function track(id: string) {
    if (shows(id) === loaded.current.has(id)) return;
    if (shows(id)) loaded.current.set(id, []);
    else loaded.current.delete(id);
    setMessages(Object.fromEntries(loaded.current));
  }
  // An older response never overwrites a newer one (e.g. Working after Idle).
  const [order] = useState(freshness);
  // The chat messages this kernel had not received when the app last closed wait again.
  const [unsent, setUnsent] = useState<Outgoing[]>(() =>
    unsentMessagesFor(server),
  );
  // What this kernel did not take before the app last closed is here again, where it was.
  const [restored] = useState(() => unsentFor(server));
  // The owner's inputs to sessions, until their records or queues show them.
  const [inputs, setInputs] = useState<SentInput[]>(restored);
  // Synchronous: the desktop can ask to restart before React renders a send or its failure.
  const waitingInputs = useRef(
    new Map<string, SentInput>(restored.map((input) => [input.id, input])),
  );
  const nativeInputs = useRef(new Map<string, Promise<ChatSession>>());
  const [outgoing] = useState(() =>
    outbox(
      post,
      setUnsent,
      // A message refused on its way again comes back to its chat's box.
      (e, message) => {
        setError(errorMessage(e));
        returnToDraft(message.conversation_id, message.text);
      },
      (waiting) => keepUnsentMessages(server, waiting),
      unsentMessagesFor(server),
    ),
  );
  // A client that reads what it kept after the first screen says so then; what it read
  // between the first screen and now is taken at once.
  useEffect(() => {
    const adopt = () => {
      const back = unsentFor(server).filter(
        (input) => !waitingInputs.current.has(input.id),
      );
      for (const input of back) waitingInputs.current.set(input.id, input);
      if (back.length) setInputs((all) => [...all, ...back]);
      outgoing.restore(unsentMessagesFor(server));
    };
    adopt();
    return onUnsent(adopt);
  }, [server, outgoing]);
  // How far the person has read each chat and seen each session, kept by the kernel for all
  // their clients.
  const [positions] = useState(() =>
    readPositions((path, position) =>
      api(path, path.endsWith("/read") ? { seq: position } : { at: position }),
    ),
  );
  const readPath = (id: string) => `/conversations/${id}/read`;
  const seenPath = (id: string) => `/sessions/${id}/seen`;
  function readTo(id: string, seq: number) {
    setConversations((cs) =>
      cs.map((c) =>
        c.id === id && (c.read_seq ?? 0) < seq ? { ...c, read_seq: seq } : c,
      ),
    );
  }
  function seenTo(id: string, at: number) {
    setSessions((ss) =>
      ss.map((s) =>
        s.id === id && (s.seen_at ?? 0) < at ? { ...s, seen_at: at } : s,
      ),
    );
  }
  /** The person read the chats shown as far as they are loaded, if they are looking. */
  function readOpen() {
    if (!isLooking()) return;
    for (const [id, shown] of loaded.current) {
      const last = shown.at(-1)?.seq;
      if (last && positions.move(readPath(id), last)) readTo(id, last);
    }
  }

  function requestAttach(
    discovered_session_id: string,
    agent: { name?: string; actor_id?: string } = {},
  ) {
    return api<{ actor: Actor | null; session: ChatSession }>(
      "/sessions/attach",
      { discovered_session_id, ...agent },
    );
  }
  async function attachSession(
    discoveredId: string,
    agent?: { name?: string; actor_id?: string },
  ) {
    const opened = await requestAttach(discoveredId, agent);
    await listSessions();
    return opened;
  }

  /** Every input addressed to the same discovered record shares its workspace session. */
  function nativeInputSession(input: SentInput) {
    const id = input.session_id;
    const known = nativeInputs.current.get(id);
    if (known) return known;
    const opened = (async () => {
      const identity = input.nativeIdentity;
      if (input.status === "failed" && identity) {
        const { sessions } = await listSessions();
        const linked = sessions.find(
          (s) =>
            s.harness === identity.harness &&
            s.native_session_id === identity.native_session_id &&
            s.status !== "stopped",
        );
        if (linked) return linked;
      }
      const { session } = await requestAttach(id);
      void background(listSessions());
      return session;
    })();
    nativeInputs.current.set(id, opened);
    void opened.catch(() => nativeInputs.current.delete(id));
    return opened;
  }

  async function sendInput(sent: SentInput) {
    let input = sent;
    // In place, in the order they were sent.
    const now = (
      status: SentInput["status"],
      error?: string,
      queueId?: string,
      lost?: boolean,
    ) => {
      const next = { ...input, status, error, queueId, lost };
      // Until the kernel has it, it is kept here, through a restart of the app too.
      if (status === "sent") {
        waitingInputs.current.delete(input.id);
        forgetUnsent(input.id);
      } else {
        waitingInputs.current.set(input.id, next);
        noteUnsent(server, next);
      }
      setInputs((all) =>
        all.some((i) => i.id === input.id)
          ? all.map((i) => (i.id === input.id ? next : i))
          : [...all, next],
      );
    };
    // Written to its kernel: from here, a failure with no answer may have reached it.
    let posted = false;
    now("sending");
    try {
      let attached: ChatSession | undefined;
      if (input.native) {
        attached = await nativeInputSession(input);
        input = { ...input, native: false, session_id: attached.id };
        now("sending");
      }
      const { agent } = input;
      posted = true;
      const taken = await api<{
        queued?: QueueItem;
        /** Handed to the harness, and kept by the kernel under this id until the session has it. */
        kept?: string;
        /** A command the kernel ran itself: the session has no input of it. */
        ran?: boolean;
        session?: ChatSession;
        created?: boolean;
      }>(
        agent
          ? `/actors/${agent.id}/input`
          : `/sessions/${input.session_id}/input`,
        {
          text: input.text,
          mode: input.mode,
          ...(input.images.length ? { images: input.images } : {}),
          ...(agent?.folder ? { folder: agent.folder } : {}),
        },
      );
      // Written to an agent, the kernel says which session took it: it shows there.
      const session = agent ? taken.session : undefined;
      if (session && session.id !== input.session_id)
        input = {
          ...input,
          session_id: session.id,
          after: 0,
          unplaced: !taken.created,
        };
      if (taken.ran) {
        waitingInputs.current.delete(input.id);
        forgetUnsent(input.id);
        setInputs((all) => all.filter((i) => i.id !== input.id));
        return taken;
      }
      // The kernel keeps it under this id, in its queue or handed over, until the session
      // has it: where it is, the kernel says.
      now("sent", undefined, taken.queued?.id ?? taken.kept);
      // A queue snapshot is not an acknowledgement by the native transcript. In
      // particular, the runner can drain the queue before this GET even starts.
      if (taken.queued) noteQueued(server, input.session_id, taken.queued);
      if (taken.queued || taken.kept) void readQueue(server, input.session_id);
      if (session) void background(listSessions());
      return attached ? { ...taken, session: attached } : taken;
    } catch (e) {
      const answered = e instanceof ApiError && e.status < 500;
      now("failed", errorMessage(e), undefined, posted && !answered);
      throw e;
    }
  }

  function merge(id: string, incoming: Message[]) {
    outgoing.received(incoming.map((m) => m.id));
    const had = loaded.current.get(id);
    if (!had) return;
    loaded.current.set(id, mergeMessages(had, incoming));
    setMessages(Object.fromEntries(loaded.current));
    readOpen();
  }
  async function page(id: string, after: number, limit = PAGE) {
    const request = order.start();
    const result = await api<MessagePage>(
      `/conversations/${id}/messages?after=${after}&limit=${limit}`,
    );
    merge(
      id,
      result.messages.filter((m) => order.accept(`${id}:${m.seq}`, request)),
    );
    return result;
  }
  async function post({ conversation_id, id, text }: Outgoing) {
    // Reads and actions share one order: a late answer never undoes a newer state.
    const request = order.start();
    const sent = await api<Message>(
      `/conversations/${conversation_id}/messages`,
      {
        id,
        text,
        reply_to_delivery_id: null,
      },
    );
    if (order.accept(`${conversation_id}:${sent.seq}`, request))
      merge(conversation_id, [sent]);
    setConversations((cs) =>
      cs.map((c) =>
        c.id === conversation_id
          ? mergeConversation(c, {
              ...c,
              last_seq: sent.seq,
              last_message: {
                author_id: sent.author_id,
                text: sent.text,
                created_at: sent.created_at,
              },
            })
          : c,
      ),
    );
  }
  async function readFrom(id: string, after: number) {
    for (let cursor = after; loaded.current.has(id);) {
      const result = await page(id, cursor);
      if (!result.has_more) return;
      cursor = result.next_cursor;
    }
  }
  async function listConversations() {
    const { conversations } = await order.run(
      "conversations",
      () => api<{ conversations: Conversation[] }>("/conversations"),
      ({ conversations }) => {
        for (const c of conversations)
          positions.heard(readPath(c.id), c.read_seq ?? 0);
        setConversations((cs) => {
          const current = new Map(cs.map((c) => [c.id, c]));
          return conversations.map((c) =>
            mergeConversation(current.get(c.id), c),
          );
        });
      },
    );
    return conversations;
  }
  const listSessions = () => {
    const asked = tails.current.count;
    return order.run(
      "sessions",
      () => api<{ sessions: ChatSession[] }>("/sessions"),
      ({ sessions: read }) => {
        // How a record ends was told of some while this was read: that is newer than it.
        const sessions = read.map((s) => {
          const told = tails.current.of.get(s.id);
          return told && told.at > asked ? { ...s, ...told.tail } : s;
        });
        for (const s of sessions)
          positions.heard(seenPath(s.id), s.seen_at ?? 0);
        // An agent's thread is its sessions: one shown is read again when they change.
        const now = sessions.map((s) => `${s.id}:${s.status}`).join();
        if (now !== listed.current) threadsNotice(server);
        listed.current = now;
        // What was seen here meanwhile is not taken back. One read again as it was stays the
        // one held: whoever shows it has nothing to draw.
        setSessions((current) => {
          const held = new Map(current.map((s) => [s.id, s]));
          return sessions.map((s) => {
            const was = held.get(s.id);
            const here = was?.seen_at ?? 0;
            const now = here > (s.seen_at ?? 0) ? { ...s, seen_at: here } : s;
            return was && JSON.stringify(was) === JSON.stringify(now)
              ? was
              : now;
          });
        });
      },
    );
  };
  const listApprovals = () =>
    order.run(
      "approvals",
      () => api<{ approvals: Approval[] }>("/chat/approvals"),
      ({ approvals }) => {
        setApprovals(approvals);
        // A request no longer asked, answered here or anywhere, keeps no draft of its answer.
        keepAnswerDraftsOf(
          server,
          approvals
            .filter((approval) => approval.status === "pending")
            .map((approval) => approval.id),
        );
      },
    );
  function sync() {
    void outgoing.flush(); // A reconnection may also unblock the chat outbox.
    return readSnapshot();
  }
  async function readSnapshot() {
    const [current] = await Promise.all([
      listConversations(),
      listSessions(),
      listApprovals(),
    ]);
    setKnownOf(server);
    // Re-read shown pages too: delivery states may have changed meanwhile.
    await Promise.all(
      [...loaded.current].map(([id, shown]) => {
        const first = shown[0]?.seq;
        const last = current.find((c) => c.id === id)?.last_seq ?? 0;
        return readFrom(id, first ? first - 1 : pageBefore(last));
      }),
    );
  }
  const background = (work: Promise<unknown>) =>
    work.then(
      () => setError(""),
      (e: unknown) => setError(errorMessage(e)),
    );

  function onEvent(event: ChatEvent) {
    if (refreshesSessions(event)) void background(listSessions());
    // What its harness holds may be what changed: whoever shows it reads it again.
    if (event.type === "session.changed") harnessNotice(event.session_id);
    switch (event.type) {
      case "message.created":
        setConversations((cs) =>
          cs.map((c) =>
            c.id === event.conversation_id
              ? { ...c, last_seq: Math.max(c.last_seq, event.seq) }
              : c,
          ),
        );
        // Events carry IDs, not message text. Fetch previews even for closed chats.
        void background(listConversations());
        if (loaded.current.has(event.conversation_id))
          void background(
            readFrom(
              event.conversation_id,
              loaded.current.get(event.conversation_id)!.at(-1)?.seq ??
                pageBefore(event.seq),
            ),
          );
        return;
      case "delivery.changed": {
        const shown = loaded.current
          .get(event.conversation_id)
          ?.find((m) => m.id === event.message_id);
        if (shown)
          void background(page(event.conversation_id, shown.seq - 1, 1));
        return;
      }
      case "conversation.changed":
        return void background(listConversations());
      case "approval.changed":
        return void background(listApprovals());
      case "read.changed":
        if (event.kind === "conversation") {
          positions.heard(readPath(event.id), event.position);
          return readTo(event.id, event.position);
        }
        positions.heard(seenPath(event.id), event.position);
        return seenTo(event.id, event.position);
      case "session.live":
        return liveNotice(event);
      case "session.queue":
        return queueNotice(server, event.session_id);
      case "accounts.changed":
        return accountsNotice();
      case "network.changed":
        hostsNotice(server);
        return networkNotice(server);
      case "meeting.changed":
        return meetingsNotice(server);
      case "shift.changed":
        return shiftNotice(server);
      case "home.changed":
        return homeNotice(server, event.revision);
      case "terminal.output":
        return terminalNotice(event);
      case "extensions.changed":
        extensionsNotice();
        return uiResync();
      case "background_command.changed":
        return backgroundNotice(event);
      case "extension.event":
      case "extension.view":
        return uiNotice(event);
      case "session.edited":
        tails.current.of.delete(event.session_id);
        resetStream(event.session_id);
        setInputs((all) =>
          all.filter(
            (i) => i.session_id !== event.session_id || i.status !== "sent",
          ),
        );
        return recordEdited(event.session_id);
      case "session.output": {
        const { session_id, end, type: _, event_id: __, ...tail } = event;
        setOutputs((all) => ({
          ...all,
          // The time the kernel read in the record, never when the notice came.
          [session_id]: { end, at: tail.output_at ?? all[session_id]?.at },
        }));
        // How the record now ends rides on the notice: the session updates in place.
        tails.current.of.set(session_id, { at: ++tails.current.count, tail });
        if (Object.keys(tail).length)
          setSessions((ss) =>
            ss.map((s) => (s.id === session_id ? { ...s, ...tail } : s)),
          );
        return;
      }
    }
  }

  // Notices may have been missed: live state, records on screen, terminals, extensions and
  // background commands are read again too.
  function resyncAll() {
    liveResync();
    queueResync(server);
    threadsNotice(server);
    accountsNotice();
    hostsNotice(server);
    networkNotice(server);
    meetingsNotice(server);
    shiftNotice(server);
    homeNotice(server);
    recordsResync();
    terminalResync();
    extensionsNotice();
    uiResync();
    backgroundResync();
    harnessResync();
    void background(sync());
  }
  useEffect(() => {
    if (!enabled) return;
    void background(sync());
    return connectRealtime({
      kernel: server,
      event: onEvent,
      sync: resyncAll,
      readWhileDisconnected: async () => {
        if (!isLooking()) return;
        // Read what this window shows even if no notice can reach it. In particular,
        // never call input(), retryInput() or flush the outbox to reconcile a lost event.
        liveResync();
        queueResync(server);
        await Promise.all([background(readSnapshot()), recordsResync()]);
      },
      status: setRealtime,
    });
    // Handlers only use refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    // Back in view, what may have been missed meanwhile is read again: a phone's connection
    // can live through a suspension with its notices lost, and no reconnection says so.
    return whenLooking(() => {
      if (isLooking()) resyncAll();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => {
    outgoing.open();
    return () => outgoing.close();
  }, [outgoing]);
  // What arrived while the person looked away is read when they look again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => whenLooking(readOpen), []);
  useEffect(() => {
    // Also retried on a timer: the kernel can return without a realtime reconnect.
    if (!enabled || !unsent.length) return;
    const timer = setInterval(() => void outgoing.flush(), 3000);
    return () => clearInterval(timer);
  }, [enabled, unsent.length, outgoing]);
  useEffect(() => {
    // A read that failed is tried again by itself until the kernel answers: the error it
    // left goes with the first one that succeeds, and nobody has to act on it.
    if (!enabled || !error) return;
    const timer = setInterval(() => void background(sync()), 3000);
    return () => clearInterval(timer);
    // sync and background only use refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, error]);

  /** Reads a chat that came into view from its latest page. */
  const readLatest = (id: string, last: number) =>
    void background(readFrom(id, pageBefore(last)));
  function select(conversation?: Conversation) {
    const before = open.current;
    open.current = conversation?.id;
    if (before) track(before);
    setOpenId(conversation?.id);
    if (!conversation || loaded.current.has(conversation.id)) return;
    track(conversation.id);
    readLatest(conversation.id, conversation.last_seq);
  }
  /**
   * A view shows a chat beside the selected one, until what it returns is called: the chat is
   * read as it changes and counts as read, as the selected one.
   */
  function follow(conversation: Pick<Conversation, "id" | "last_seq">) {
    const { id } = conversation;
    followed.current.set(id, (followed.current.get(id) ?? 0) + 1);
    if (!loaded.current.has(id)) {
      track(id);
      readLatest(id, conversation.last_seq);
    }
    return () => {
      const left = (followed.current.get(id) ?? 1) - 1;
      if (left) followed.current.set(id, left);
      else followed.current.delete(id);
      track(id);
    };
  }
  function replace<T extends { id: string }>(items: T[], item: T) {
    return items.some((i) => i.id === item.id)
      ? items.map((i) => (i.id === item.id ? item : i))
      : [...items, item];
  }

  async function submit(
    id: string,
    action: "decision" | "answer",
    body: unknown,
  ) {
    try {
      await order.run(
        "approvals",
        () =>
          api<{ approval: Approval }>(`/chat/approvals/${id}/${action}`, body),
        ({ approval }) => {
          if (approval.status !== "pending")
            forgetAnswerDraft(server, approval.id);
          setApprovals((as) => replace(as, approval));
        },
      );
      setAttempts((was) =>
        was[id] === "failed" ? { ...was, [id]: "resent" } : was,
      );
    } catch (error) {
      setAttempts((was) => ({ ...was, [id]: "failed" }));
      throw error;
    }
  }

  function applyConversation({ conversation }: { conversation: Conversation }) {
    setConversations((cs) =>
      replace(
        cs,
        mergeConversation(
          cs.find((c) => c.id === conversation.id),
          conversation,
        ),
      ),
    );
  }

  // An input on its way is waited for: it is about to arrive or to fail. What this client
  // keeps through its own closing holds no one back; only where nothing keeps it, what is
  // being written included, does leaving lose it.
  const leaveReason = () =>
    [...waitingInputs.current.values()].some((i) => i.status === "sending")
      ? "Wait for the Console input to finish sending."
      : !unsentKept() && waitingInputs.current.size
        ? "Retry or remove the failed Console input."
        : !unsentKept() && outgoing.pending()
          ? "Messages are waiting to be sent."
          : draftsKept()
            ? undefined
            : "Send or clear what you are writing before leaving this workspace.";

  return {
    conversations,
    sessions,
    outputs,
    approvals: requests,
    /** The sessions and the chats were read once: with none, there are none. */
    known: knownOf === server,
    openId,
    /** The selected chat's messages, as far as loaded. */
    messages: (openId && messages[openId]) || none,
    /** Any shown chat's messages, as far as loaded. */
    messagesOf,
    realtime,
    error,
    select,
    follow,
    /** The person saw a session's work up to `at`, in ms, here: their other clients follow. */
    /** The person read a chat's words up to `seq` elsewhere than in it, as where it waited for them. */
    markRead(id: string, seq: number) {
      if (positions.move(readPath(id), seq)) readTo(id, seq);
    },
    markSeen(sessionId: string, at: number) {
      if (positions.move(seenPath(sessionId), at)) seenTo(sessionId, at);
    },
    /** An earlier page of a shown chat: the selected one unless another is named. */
    async loadEarlier(id = open.current) {
      const first = (id && loaded.current.get(id)?.[0]?.seq) || 1;
      if (id && first > 1)
        await page(id, pageBefore(first - 1), Math.min(PAGE, first - 1));
    },
    unsent,
    canLeave: () => !leaveReason(),
    leaveReason,
    send: (conversation: Conversation, draft: { id: string; text: string }) =>
      outgoing.send({ conversation_id: conversation.id, ...draft }),
    async pause(conversation: Conversation, paused: boolean) {
      await order.run(
        "conversations",
        () =>
          api<{ conversation: Conversation }>(
            `/conversations/${conversation.id}/pause`,
            { paused },
          ),
        applyConversation,
      );
    },
    /** The owner closes a thread: its agents stop coordinating there. */
    async close(thread: Conversation) {
      await order.run(
        "conversations",
        () =>
          api<{ conversation: Conversation }>(
            `/conversations/${thread.id}/close`,
            {},
          ),
        applyConversation,
      );
    },
    async create(
      kind: Conversation["kind"],
      title: string,
      members: NewMember[],
    ) {
      const { conversation } = await order.run(
        "conversations",
        () =>
          api<{ conversation: Conversation }>("/conversations", {
            kind,
            title,
            members,
          }),
        applyConversation,
      );
      // A new chat cannot be stale: it is listed even if a newer list came first.
      setConversations((cs) =>
        cs.some((c) => c.id === conversation.id) ? cs : [...cs, conversation],
      );
      return conversation;
    },
    /** An agent enters with the session named, or with the one the kernel picks for it. */
    async addMember(
      conversation: Conversation,
      actor_id: string,
      session_id?: string,
    ) {
      await order.run(
        "conversations",
        () =>
          api<{ conversation: Conversation }>(
            `/conversations/${conversation.id}/members`,
            { actor_id, session_id },
          ),
        applyConversation,
      );
    },
    async rename(actorId: string, name: string) {
      await api(`/actors/${actorId}/name`, { name });
    },
    /** What a session is producing right now, before its native record has it. */
    live: (sessionId: string) =>
      api<LiveRead>(`/sessions/${encodeURIComponent(sessionId)}/live`),
    /** The native sessions on this computer, running and saved, that ZeroLux can open. */
    discover: () => api<Discovery>("/sessions/discover"),
    /**
     * Opens a found session in ZeroLux: for an agent (`actor_id`, or a new one by `name`),
     * or as the owner's own with neither.
     */
    attach: attachSession,
    /**
     * Continues a native session of the project: it comes into the workspace as the owner's
     * own, then takes the words as its first input, shown at its end like any other (`after`:
     * where the record read ends). Answers the session.
     */
    async continueNative(
      discoveredId: string,
      text: string,
      images: InputImage[] = [],
      after = 0,
    ) {
      const { session } = await attachSession(discoveredId);
      void sendInput({
        id: newId(),
        session_id: session.id,
        text,
        images,
        mode: "steer",
        after,
        status: "sending",
      }).catch(() => undefined);
      return session;
    },
    /** Runs a command of the session's that is no input of it (`SessionCommand.runs`). */
    runCommand: (sessionId: string, text: string) =>
      api(`/sessions/${encodeURIComponent(sessionId)}/input`, { text }),
    /** A new session ZeroLux runs in a folder, with or without an agent. */
    async createSession(input: NewSession) {
      const created = await api<{ actor: Actor | null; session: ChatSession }>(
        "/sessions",
        input,
      );
      await listSessions();
      return created;
    },
    /** A new session that goes on from this one, whole or before one of its inputs. */
    async forkSession(sessionId: string, fork: SessionFork = {}) {
      const forked = await api<{ actor: Actor | null; session: ChatSession }>(
        `/sessions/${sessionId}/fork`,
        fork,
      );
      await listSessions();
      return forked;
    },
    /** Replace a previous input in the same native session. No fork, file rewind, or replay. */
    editInput: (sessionId: string, at: number, text: string) =>
      api(`/sessions/${encodeURIComponent(sessionId)}/edit-input`, {
        at,
        text,
      }).then(() => {
        resetStream(sessionId);
        setInputs((all) =>
          all.filter((i) => i.session_id !== sessionId || i.status !== "sent"),
        );
        return recordEdited(sessionId);
      }),
    /** The session's files as they were before its input at `at`; `dryRun` only says what. */
    rewindFiles: (sessionId: string, at: number, dryRun = false) =>
      api<{ result: FilesRewind }>(`/sessions/${sessionId}/rewind-files`, {
        at,
        dry_run: dryRun,
      }).then(({ result }) => result),
    /** The owner renames, pins or archives a session; what is left out stays. */
    async updateSession(
      sessionId: string,
      /** `budget_usd` 0 takes the budget away; `shared` only its person changes. */
      change: {
        title?: string;
        pinned?: boolean;
        archived?: boolean;
        budget_usd?: number;
        shared?: SessionShare;
      },
    ) {
      await order.run(
        "sessions",
        () => patch<{ session: ChatSession }>(`/sessions/${sessionId}`, change),
        ({ session }) =>
          setSessions((ss) =>
            replace(ss, { ...ss.find((s) => s.id === session.id), ...session }),
          ),
      );
    },
    /** Cooperatively closes an idle terminal pi; recovery preserves its native identity. */
    async takeoverPi(sessionId: string) {
      try {
        await api(`/sessions/${sessionId}/takeover`, {});
      } finally {
        // A lost acknowledgement is not retried; show the authoritative session state.
        await listSessions().catch(() => {});
      }
    },
    /**
     * Stops the turn a session is working on, not the session. True when the harness stopped
     * it; an error says what this harness or integration cannot do.
     */
    async interrupt(sessionId: string) {
      try {
        const { interrupted } = await api<{ interrupted: boolean }>(
          `/sessions/${sessionId}/interrupt`,
          {},
        );
        return interrupted;
      } finally {
        await listSessions().catch(() => {});
      }
    },
    /**
     * Writes the owner's own words into a session as native input, not as a chat message. A
     * session at rest with nothing queued starts a turn with them; a working one queues them
     * for the next turn, with all that waits, after the one in progress (`queue`), or takes them into it
     * (`steer`) or in place of it (`interrupt`). Images go with them; with images the text may
     * be empty. It shows at the session's end, by `sentInputs`, until the events show it, or
     * in the queue once held there; `after` is where the record shown ends, else the last
     * notice says. A failed one stays there with its error.
     */
    input: (
      record: string | (RecordOf & { nativeIdentity?: NativeIdentity }),
      text: string,
      mode: InputMode = "queue",
      images: InputImage[] = [],
      after?: number,
    ) => {
      const sessionId = typeof record === "string" ? record : record.sessionId;
      return sendInput({
        id: newId(),
        session_id: sessionId,
        ...(typeof record !== "string" && record.native
          ? { native: true, nativeIdentity: record.nativeIdentity }
          : {}),
        text,
        images,
        mode,
        after: after ?? ends.current[sessionId]?.end ?? 0,
        ...(after === undefined && ends.current[sessionId] === undefined
          ? { unplaced: true }
          : {}),
        status: "sending",
      });
    },
    /**
     * Writes the owner's words to an agent, not to one of its sessions. They go on in its last
     * session in its folder, started again by itself if it stopped; in a new one when there is
     * none; in `folder`, which becomes the agent's, when one is named. The
     * answer names the session that took them. Meanwhile they show as `input`'s do, in
     * `shown`, the session shown as the agent's now, after `after`, where its record shown
     * ends.
     */
    inputAgent: async (
      actorId: string,
      text: string,
      {
        mode = "queue",
        images = [],
        folder,
        shown = "",
        after = ends.current[shown]?.end,
      }: {
        mode?: InputMode;
        images?: InputImage[];
        folder?: string;
        shown?: string;
        after?: number;
      } = {},
    ) => {
      const taken = await sendInput({
        id: newId(),
        session_id: shown,
        agent: { id: actorId, folder },
        text,
        images,
        mode,
        after: after ?? 0,
        ...(after === undefined ? { unplaced: true } : {}),
        status: "sending",
      });
      return { session: taken.session!, created: taken.created ?? false };
    },
    /** Whether something written to a session did not go: it waits there, to send again. */
    notSent: (sessionId: string) =>
      inputs.some((i) => i.session_id === sessionId && i.status === "failed"),
    /**
     * A session's inputs that neither its record nor its queue show yet, failed ones included;
     * `from` is where the events shown start in its record, `handing` what its kernel says
     * is being handed to its harness (`useHanding`), `queuedHere` the view's own note of the
     * inputs it saw in a queue, `running` the commands of its person's that show as they run.
     */
    sentInputs: useCallback(
      (
        sessionId: string,
        blocks: SessionBlock[],
        queue: QueuedInput[],
        from?: number,
        waiting: QueueItem[] = [],
        handing?: string[],
        queuedHere?: Set<string>,
        running?: string[],
      ) => {
        const unseen = unseenInputs(
          inputs,
          sessionId,
          blocks,
          queue,
          from,
          waiting,
          handing,
          queuedHere,
          running,
        );
        // A late native record can prove that an input reported as failed did arrive.
        for (const input of inputs) {
          if (
            input.session_id === sessionId &&
            input.status === "failed" &&
            !unseen.some((i) => i.id === input.id)
          ) {
            waitingInputs.current.delete(input.id);
            forgetUnsent(input.id);
          }
        }
        return unseen;
      },
      [inputs],
    ),
    /**
     * An input the session took and never recorded, as `useUnrecordedInputs` finds: it shows
     * as failed, to send again or let go.
     */
    unrecordedInput(input: SentInput) {
      if (input.status !== "sent") return;
      const failed = {
        ...input,
        status: "failed" as const,
        error: "The session did not record this input.",
        lost: true,
      };
      waitingInputs.current.set(input.id, failed);
      noteUnsent(server, failed);
      setInputs((all) => all.map((i) => (i.id === input.id ? failed : i)));
    },
    /** Sends a failed input again, the same, where it was. */
    async retryInput(id: string) {
      const input = waitingInputs.current.get(id);
      if (input?.status === "failed") await sendInput(input);
    },
    /** Lets a failed input go. */
    dropInput(id: string) {
      waitingInputs.current.delete(id);
      forgetUnsent(id);
      setInputs((all) => all.filter((i) => i.id !== id));
    },
    /** Takes an input out of a session's queue before it runs. */
    removeQueued: async (sessionId: string, itemId: string) => {
      await removeQueued(server, sessionId, itemId);
      setInputs((all) =>
        all.filter((i) => i.session_id !== sessionId || i.queueId !== itemId),
      );
    },
    /** Rewrites an input waiting in a session's queue. */
    editQueued: async (sessionId: string, itemId: string, text: string) => {
      await editQueued(server, sessionId, itemId, text);
      setInputs((all) =>
        all.map((i) =>
          i.session_id === sessionId && i.queueId === itemId
            ? { ...i, text }
            : i,
        ),
      );
    },
    /** Sends a waiting input now: into the turn in progress, or as a turn at rest. */
    sendQueued: (sessionId: string, itemId: string) =>
      sendQueued(server, sessionId, itemId),
    /** Puts a session's waiting inputs in this order. */
    reorderQueue: (sessionId: string, ids: string[]) =>
      reorderQueue(server, sessionId, ids),
    /** Empties a session's queue. */
    clearQueue: async (sessionId: string) => {
      const queue = await api<{ queue: QueueItem[] }>(
        `/sessions/${sessionId}/queue`,
      );
      await clearQueue(server, sessionId);
      const removed = new Set(queue.queue.map((q) => q.id));
      setInputs((all) =>
        all.filter(
          (i) =>
            i.session_id !== sessionId || !i.queueId || !removed.has(i.queueId),
        ),
      );
    },
    /**
     * Starts the harness's own compaction of a session's history, to give its context room
     * again, with what the summary should keep. The session's events show the summary, or
     * why it failed.
     */
    async compact(sessionId: string, instructions?: string) {
      await api(`/sessions/${sessionId}/compact`, {
        instructions: instructions || null,
      });
    },
    async stop(sessionId: string) {
      try {
        await order.run(
          "sessions",
          () =>
            api<{ session: ChatSession }>(`/sessions/${sessionId}/stop`, {}),
          ({ session }) => setSessions((ss) => replace(ss, session)),
        );
      } finally {
        await listSessions().catch(() => {});
      }
    },
    /** Allows a permission as far as `scope` says, or denies it with the owner's `reason`. */
    async decide(
      approvalId: string,
      decision: "allow" | "deny",
      how: { scope?: ApprovalScope; reason?: string } = {},
    ) {
      await submit(approvalId, "decision", { decision, ...how });
    },
    async answer(approvalId: string, answer: QuestionAnswer | FormAnswer) {
      await submit(approvalId, "answer", answer);
    },
  };
}
export type Chat = ReturnType<typeof useChat>;

/**
 * A chat's messages for a view that shows it, whichever chat is selected: followed while the
 * view is there, with its earlier pages on demand. Two views can show two chats side by side.
 */
export function useMessages(
  chat: Pick<Chat, "follow" | "messagesOf" | "loadEarlier">,
  conversation: Pick<Conversation, "id" | "last_seq"> | undefined,
) {
  const id = conversation?.id;
  useEffect(
    () => (conversation ? chat.follow(conversation) : undefined),
    // Followed from where the chat is when it comes into view; `follow` only uses refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  );
  return {
    messages: id ? chat.messagesOf(id) : none,
    loadEarlier: () => chat.loadEarlier(id),
  };
}
/** Runs an owner action with the shared busy/error state, then refreshes. */
export type Perform = (operation: () => Promise<void>) => Promise<boolean>;
