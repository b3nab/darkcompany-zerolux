import { createHash, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { kernelURL } from "./kernel-url.ts";

export interface ChatSession {
  id: string;
  /** The agent the session works for; null for the owner's own session. */
  actor_id: string | null;
  harness: string;
  native_session_id: string;
  workspace: string;
  status: string;
  /** Why the session needs attention, while it does. */
  attention_reason?: string | null;
}
export interface Member {
  actor_id: string;
  name: string;
  kind: string;
  session_id: string | null;
}
export interface Conversation {
  id: string;
  kind: string;
  title: string;
  paused: boolean;
  /** In a thread, its participants: the agents who write there. */
  members: Member[];
  /** What a thread hangs under, a chat or a thread, and the message there it is about. */
  parent_id?: string | null;
  root_message_id?: string | null;
  closed_at?: number | null;
}
export interface ChatMessage {
  id: string;
  conversation_id: string;
  author_id: string;
  text: string;
  seq: number;
}
export interface Delivery {
  id: string;
  session_id: string;
  status: string;
  message: ChatMessage;
}
export interface Inbox {
  session: ChatSession;
  /** The workspace of this link; an agent in several workspaces reads it in each envelope. */
  workspace?: { id: string; name: string };
  conversations: Conversation[];
  deliveries: Delivery[];
}
/** Who wrote a batch: the owner, or another agent, whose message is peer input. */
export type Sender =
  | { kind: "owner" }
  | { kind: "peer"; actor_id: string; name: string };
/** One sender's consecutive messages in one chat; its ID is the last delivery's. */
export interface Batch {
  content: string;
  id: string;
  from: Sender;
  chat: string;
}
export interface ChatHost {
  /** The harness the link must be for, e.g. "pi" or "claude-code". */
  harness: string;
  nativeSessionId: string;
  workspace: string;
  /**
   * The folder ZeroLux names for the session now, when its harness moves sessions between
   * folders (Claude Code: `/cd`, a worktree). A host whose sessions stay where they began has
   * none, and a link that names another folder is refused.
   */
  moved?(workspace: string): void;
  idle(): boolean;
  /** Everything waiting, in one delivery: the agent reads it all at once. */
  send(batches: Batch[]): void;
  abort(): void;
  notify(text: string): void;
  /**
   * ZeroLux no longer has what it was told live, as after it starts again: what lasts
   * beyond a change, as the queue, is said again.
   */
  liveLost?(): void;
}
export type ChatRequest = <T>(path: string, body?: unknown) => Promise<T>;
/** A request ZeroLux refused: why, as the kernel said it, else its status alone. */
export class ChatHttpError extends Error {
  constructor(
    public readonly status: number,
    reason?: string,
  ) {
    super(reason || `ZeroLux chat HTTP ${status}`);
  }
}
/** The kernel's `error` in a refusal's body; nothing else of it. */
function reasonOf(body: string) {
  try {
    const said = (JSON.parse(body) as { error?: unknown } | null)?.error;
    return typeof said === "string" ? said : undefined;
  } catch {
    return undefined;
  }
}
/** What a write in a chat tells the agent: the message's ID, which a thread opens on. */
export function posted({
  id,
  outcome,
}: {
  id: string;
  outcome: "published" | "pending";
}) {
  return outcome === "published"
    ? `Message ${id} saved in ZeroLux.`
    : `ZeroLux is unreachable right now; your message ${id} is kept and will be published once it is back. Do not send it again.`;
}
/** A revoked link whose session goes on: nothing reaches the agent, the work is kept. */
export class ChatLinkSuspended extends Error {}
/**
 * What identifies a native message to two observers of the same pi (its extension and the
 * host reading its RPC output): a digest of the whole message, canonically serialized. Only
 * the digest travels or is kept; two different inputs with the same time and shape differ.
 */
export function nativeFingerprint(message: unknown): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value as object)
              .sort()
              .map((key) => [
                key,
                canonical((value as Record<string, unknown>)[key]),
              ]),
          )
        : value;
  return createHash("sha256")
    .update(JSON.stringify(canonical(message)) ?? "")
    .digest("hex");
}
export function chatRequest(base: string, token: string): ChatRequest {
  const origin = kernelURL(base);
  if (!token || /[\r\n]/.test(token)) throw new Error("Invalid chat token");
  const send = origin.startsWith("https:") ? httpsRequest : httpRequest;
  return <T>(path: string, body?: unknown): Promise<T> =>
    new Promise((resolve, reject) => {
      // Direct: no environment proxy, redirect, or credential-bearing URL.
      const request = send(
        `${origin}/api${path}`,
        {
          method: body === undefined ? "GET" : "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("error", () =>
            reject(new Error("Chat response interrupted")),
          );
          response.on("end", () => {
            const body = Buffer.concat(chunks).toString("utf8");
            const status = response.statusCode;
            if (!status || status < 200 || status >= 300) {
              reject(new ChatHttpError(status ?? 502, reasonOf(body)));
              return;
            }
            try {
              resolve(JSON.parse(body) as T);
            } catch {
              reject(new Error("Invalid chat response"));
            }
          });
        },
      );
      const deadline = setTimeout(
        () => request.destroy(new Error("Chat request timed out")),
        10_000,
      );
      request.on("close", () => clearTimeout(deadline));
      request.on("error", () =>
        reject(new Error("ZeroLux chat connection unavailable")),
      );
      request.end(body === undefined ? undefined : JSON.stringify(body));
    });
}
/** What a session is producing right now, before its native record has it. */
export type LiveChange =
  | {
      /** `set` carries all of an item so far, for output a harness reports whole. */
      type: "append" | "set";
      item: string;
      kind: "text" | "thinking" | "output";
      text: string;
      /** The tool whose output it is, with what it was given: said as its output starts. */
      tool?: { name: string; input: unknown };
    }
  | { type: "done"; item: string }
  | { type: "clear" }
  /** Claude Code reports the condition it is working toward and clears it when met. */
  | { type: "goal"; goal: { objective: string; status: "active" } | null }
  /**
   * The owner's inputs waiting in the harness's queue, all of them, oldest first; and, by
   * the ids ZeroLux keeps them by, those it read into its turn that its session's record
   * does not hold yet, and those its session took from that queue into its record.
   */
  | {
      type: "queue";
      items: { id: string; text: string }[];
      reading?: string[];
      taken?: string[];
    }
  /** How full the context is and what the session has used, as the harness counts them. */
  | {
      type: "usage";
      context_tokens?: number | null;
      context_window?: number | null;
      total_tokens?: number | null;
      cost_usd?: number | null;
    }
  /** A compaction of the session's history under way, or over. */
  | { type: "compacting"; active: boolean };
/** How often streamed output reaches ZeroLux. */
const LIVE_EVERY_MS = 150;
/** Characters of one report's append: within what ZeroLux takes. */
const LIVE_APPEND = 16 * 1024;
/** A command's excerpt must not start halfway through a surrogate pair. */
export const outputTail = (text: string, length: number) =>
  text.slice(-length).replace(/^[\uDC00-\uDFFF]/, "");

interface Outgoing {
  conversation: string;
  body: { id: string; text: string; reply_to_delivery_id?: string };
}
interface Activity {
  activity: "working" | "idle";
  /** While working, the one chat the turn is for; ZeroLux shows the agent at work there. */
  conversation_id: string | null;
}
interface Envelope {
  /** Messages of one chat, in order; the envelope's ID is the last one's. */
  deliveries: Delivery[];
}
/** A conversation and each one it hangs under, up to its chat. */
function lineage(conversations: Conversation[], conversation: Conversation) {
  const up = [conversation];
  for (let c = conversation; c.parent_id && up.length < conversations.length;) {
    const parent = conversations.find((p) => p.id === c.parent_id);
    if (!parent) break;
    up.push((c = parent));
  }
  return up;
}
/** A paused chat waits, and so do the threads under it at every depth; a closed thread
 * still delivers what was written before it closed. */
function deliverable(conversations: Conversation[], id: string) {
  const c = conversations.find((c) => c.id === id);
  return !!c && !lineage(conversations, c).some((c) => c.paused);
}
/** A chat's waiting messages in order, cut where the sender changes. */
function runs(deliveries: Delivery[]) {
  const out: Delivery[][] = [];
  for (const delivery of deliveries) {
    const last = out.at(-1);
    if (last?.[0]!.message.author_id === delivery.message.author_id)
      last.push(delivery);
    else out.push([delivery]);
  }
  return out;
}
/** The owner is the chat's human; any other author is an agent, whose message is peer input. */
function sender(conversation: Conversation, author: string): Sender {
  const member = conversation.members.find((m) => m.actor_id === author)!;
  return member.kind === "human"
    ? { kind: "owner" }
    : { kind: "peer", actor_id: member.actor_id, name: member.name };
}
const revoked = (error: unknown) =>
  error instanceof ChatHttpError && [401, 403].includes(error.status);
const suspended = (error: unknown) => error instanceof ChatLinkSuspended;
/**
 * The session is this link's, in another native session than the host's. The kernel and the
 * runner move to a new native session one after the other (an edited first input names one
 * before Claude starts it): for that moment they disagree.
 */
class NativeSessionChanging extends Error {
  constructor() {
    super("The chat token does not identify this live session");
  }
}
/** How long the kernel and the host may name different native sessions of one live session. */
const NATIVE_CHANGE_MS = 30_000;
/** How long to wait before trying again what failed `attempt` times in a row: soon, then
 * less often, never longer than a minute. */
export const backoff = (attempt: number) =>
  Math.min(60_000, 1_000 * 2 ** attempt);
function checkedText(text: string) {
  if (!text.trim()) throw new Error("A chat message has text");
  return text;
}

/**
 * Transport-neutral state machine. Only a successful dispatch CAS permits a native send.
 * Long-lived native hosts pass Transport.request: credential revocation suspends their
 * bind instead of ending this single-link bridge and its owned turn.
 */
export class ChatBridge {
  private session?: ChatSession;
  /** The chats and threads of the last inbox: who is in them, which threads are open. */
  private conversations: Conversation[] = [];
  /** The workspace of this link, from the last inbox. */
  private workspace?: { id: string; name: string };
  /** Delivered to the agent and not yet read, by envelope ID. */
  private envelopes = new Map<string, Envelope>();
  /** Written by the agent while ZeroLux was unreachable, by message ID. */
  private outgoing = new Map<string, Outgoing>();
  /** Read by the agent, receipt not yet confirmed by ZeroLux: sent again, never the message. */
  private receipts = new Set<string>();
  /** Sent to the agent, its notified receipt not yet answered: a read waits for it. */
  private notifying = new Set<string>();
  private flushing?: Promise<void>;
  private closed = false;
  private inputPaused = false;
  private claiming = false;
  private dirty = false;
  private refresh?: Promise<void>;
  private nativeSettled = true;
  /** The running turn was started by a chat message and has had no private input. */
  private ownsTurn = false;
  private lastAttention?: string;
  /** The last trouble of its own this link said: over at its next good read. */
  private trouble?: string;
  /** Why each message this link cannot hand over waits, as ZeroLux was told. */
  private unreadyReasons = new Map<string, string>();
  /**
   * Troubles in a row, and when and by what the link tries again: not sooner, so a trouble
   * that comes back each time is said again less and less often.
   */
  private failures = 0;
  private retryAt = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  /** Since when the kernel has named another native session than the host's. */
  private nativeChanging?: number;
  private statusUpdates: Promise<unknown> = Promise.resolve();
  /** The agent's current state, and the last one ZeroLux confirmed. */
  private activityWanted?: Activity;
  private activityShown?: string;
  /** This turn's chat: undefined before any input, null once mixed or private. */
  private turnChat?: string | null;
  /** The delivery a native question may be attached to, while the turn is one chat's. */
  private turnOf?: string | null;
  private turnFingerprint?: string;
  /** Streamed output not yet reported, and its timer. */
  private liveChanges: LiveChange[] = [];
  private liveTimer?: ReturnType<typeof setTimeout>;
  // Reports go one after another, so ZeroLux takes them in the order they happened.
  private liveSent: Promise<unknown> = Promise.resolve();
  /** The number ZeroLux gave the last change it took. */
  private liveSeq = 0;

  constructor(
    private readonly host: ChatHost,
    private readonly request: ChatRequest,
  ) {}

  get busy() {
    return (
      this.claiming ||
      this.envelopes.size > 0 ||
      this.outgoing.size > 0 ||
      this.receipts.size > 0
    );
  }
  /** Includes inbox/dispatch requests not yet represented by an envelope. */
  get syncing() {
    return this.refresh !== undefined;
  }
  get connected() {
    return Boolean(this.session) && !this.closed;
  }
  get sessionId() {
    return this.session?.id;
  }
  /** The kernel, as this link's session: for the sessions it delegates work to. */
  async call<T>(path: string, body?: unknown): Promise<T> {
    if (!this.session || this.closed)
      throw new Error("No ZeroLux chat is connected");
    return this.request<T>(path, body);
  }
  /** Whether this link's session works for an agent: only then does it take part in chats. */
  get agent() {
    return Boolean(this.session?.actor_id);
  }
  /** Whether `chat` is one of this link's chats or threads, as of the last inbox. */
  knows(chat: string) {
    return this.conversations.some((c) => c.id === chat);
  }

  /** Pairing inspects identity only. No queue draining until LiveKit has joined. */
  async connect() {
    if (this.closed) throw new Error("Chat link is closed");
    const inbox = await this.request<Inbox>("/chat/inbox");
    this.checkSession(inbox.session);
    if (this.closed) throw new Error("Chat link was stopped during pairing");
    this.session = inbox.session;
  }

  private checkSession(session: ChatSession) {
    if (
      !session ||
      session.harness !== this.host.harness ||
      (session.workspace !== this.host.workspace && !this.host.moved) ||
      session.status === "stopped" ||
      (this.session &&
        (session.id !== this.session.id ||
          session.actor_id !== this.session.actor_id))
    )
      throw new Error("The chat token does not identify this live session");
    if (session.native_session_id !== this.host.nativeSessionId)
      throw new NativeSessionChanging();
    if (session.workspace !== this.host.workspace)
      this.host.moved?.(session.workspace);
    this.nativeChanging = undefined;
  }

  /**
   * Called by join/event/reconnect invalidations, and after a trouble by the link's own next
   * try; never by a polling timer.
   */
  invalidate(): Promise<void> {
    if (this.closed || !this.session) return Promise.resolve();
    this.dirty = true;
    if (this.refresh) return this.refresh;
    this.refresh = this.drain().finally(() => {
      this.refresh = undefined;
      if (this.dirty && !this.closed) void this.invalidate();
    });
    return this.refresh;
  }

  /** Finish admitted claims; later input remains stored while the integration updates. */
  async pauseInput() {
    this.inputPaused = true;
    await this.refresh;
  }

  resumeInput() {
    this.inputPaused = false;
    void this.invalidate();
  }

  /** Delivers everything waiting at once: into the running turn, or starting one. */
  private async drain() {
    // Claims refused in this pass wait for the next change, so another chat can go first.
    const refused = new Set<string>();
    while (this.dirty && !this.closed) {
      this.dirty = false;
      try {
        const inbox = await this.request<Inbox>("/chat/inbox");
        if (this.closed) return;
        this.checkSession(inbox.session);
        this.conversations = inbox.conversations;
        this.workspace = inbox.workspace;
        // ZeroLux answers again: once its time to try again has come, what the trouble said
        // last held is offered again.
        if (Date.now() >= this.retryAt && (await this.recovered(inbox.session)))
          refused.clear();
        this.activity(); // Resends a state ZeroLux did not confirm.
        await this.sendReceipts();
        for (const message of [...this.outgoing.values()])
          await this.resend(message).catch((error: unknown) => {
            // Still kept: ZeroLux is unreachable. Otherwise it refused this one message.
            if (this.outgoing.has(message.body.id)) throw error;
            return this.troubled(
              "ZeroLux refused a message the agent wrote while it was unreachable; it was not published",
            );
          });
        if (this.inputPaused) continue;
        const waiting = inbox.deliveries.filter(
          (d) =>
            d.status === "stored" &&
            d.session_id === this.session!.id &&
            !refused.has(d.id) &&
            deliverable(inbox.conversations, d.message.conversation_id),
        );
        if (!waiting.length) continue;
        // Chats in the order their messages wait.
        const chats = [
          ...new Set(waiting.map((d) => d.message.conversation_id)),
        ];
        const planned = chats.flatMap((id) => {
          const conversation = inbox.conversations.find((c) => c.id === id)!;
          return runs(
            waiting
              .filter((d) => d.message.conversation_id === id)
              .sort((x, y) => x.message.seq - y.message.seq),
          ).map((deliveries) => ({ conversation, deliveries }));
        });
        // Refuse before any dispatch. What cannot be handed over waits, saying why, and the
        // rest goes.
        const ready: typeof planned = [];
        for (const run of planned)
          try {
            this.envelope(
              run.deliveries,
              run.conversation,
              inbox.conversations,
            );
            ready.push(run);
          } catch (error) {
            for (const delivery of run.deliveries) refused.add(delivery.id);
            await this.unready(run.deliveries, error);
          }
        // Each message is claimed on its own; a lost answer leaves it uncertain, never resent.
        const claimed: typeof planned = [];
        let halted = false;
        for (const { conversation, deliveries } of ready) {
          const taken: Delivery[] = [];
          for (const delivery of deliveries) {
            let claim: { delivery: Delivery; message: ChatMessage };
            this.claiming = true;
            try {
              claim = await this.request(
                `/chat/deliveries/${encodeURIComponent(delivery.id)}/dispatch`,
                {},
              );
            } catch (error) {
              if (error instanceof ChatHttpError && error.status === 409) {
                refused.add(delivery.id);
                continue;
              }
              // Revoked: nothing claimed so far reaches the agent either.
              if (
                revoked(error) ||
                suspended(error) ||
                (!claimed.length && !taken.length)
              )
                throw error;
              await this.troubled(
                "A chat message could not be claimed; it stays uncertain and is not retried",
              );
              halted = true;
              break;
            } finally {
              this.claiming = false;
            }
            if (this.closed) return;
            if (
              claim.delivery.id !== delivery.id ||
              claim.delivery.session_id !== this.session!.id ||
              claim.message.id !== delivery.message.id ||
              claim.message.text !== delivery.message.text ||
              claim.message.author_id !== delivery.message.author_id ||
              claim.message.conversation_id !== conversation.id ||
              claim.delivery.status !== "uncertain"
            )
              throw new Error("Dispatch did not confirm the selected delivery");
            taken.push(delivery);
          }
          if (taken.length) claimed.push({ conversation, deliveries: taken });
          if (halted) break;
        }
        if (!claimed.length) {
          this.dirty = true; // Read again: what is ready now may be in another chat.
          continue;
        }
        if (this.closed) return; // Stopped while claiming: nothing reaches the agent.
        const batches: Batch[] = claimed.map(({ conversation, deliveries }) => {
          const id = deliveries.at(-1)!.id;
          this.envelopes.set(id, { deliveries });
          return {
            content: this.envelope(
              deliveries,
              conversation,
              inbox.conversations,
            ),
            id,
            from: sender(conversation, deliveries[0]!.message.author_id),
            chat: conversation.id,
          };
        });
        const sent = claimed.flatMap(({ deliveries }, i) =>
          deliveries.map((delivery) => ({ delivery, batch: batches[i]!.id })),
        );
        if (this.nativeSettled && this.host.idle()) this.ownsTurn = true;
        for (const { delivery } of sent) this.notifying.add(delivery.id);
        try {
          this.host.send(batches);
        } catch {
          for (const { delivery } of sent) this.notifying.delete(delivery.id);
          // A throwing native API does not prove it had no effect.
          await this.troubled(
            "Native delivery outcome is uncertain; no automatic retry",
          );
          continue;
        }
        try {
          for (const { delivery, batch } of sent)
            await this.request(
              `/chat/deliveries/${encodeURIComponent(delivery.id)}/receipt`,
              { status: "notified", native_request_id: batch },
            ).catch((error: unknown) => {
              // Already further: the agent answered or read it before this receipt landed.
              if (!(error instanceof ChatHttpError && error.status === 409))
                throw error;
            });
        } finally {
          for (const { delivery } of sent) this.notifying.delete(delivery.id);
        }
        await this.sendReceipts(); // Reads that waited for their notified receipt.
        // What arrived meanwhile follows right away.
        this.dirty = true;
      } catch (error) {
        if (revoked(error)) {
          await this.stop();
          return;
        }
        if (suspended(error)) return; // Kept for the next bind.
        if (error instanceof NativeSessionChanging) {
          this.nativeChanging ??= Date.now();
          // Nothing was claimed or sent: read again once the other side has moved too.
          if (Date.now() - this.nativeChanging < NATIVE_CHANGE_MS) {
            setTimeout(() => void this.invalidate(), 250);
            return;
          }
        }
        await this.troubled(
          "Chat synchronization needs attention; no native work was retried",
        );
      }
    }
    // Every trouble it said is over: the next one waits the shortest time again.
    if (this.trouble === undefined) this.failures = 0;
  }

  /**
   * A trouble of this link's own, as its synchronization or its host finds one: said once,
   * over at its next good read. The link tries again by itself, as nothing else may follow:
   * a kernel that is back says nothing to anyone.
   */
  private troubled(reason: string) {
    this.trouble = reason;
    this.retry();
    return this.attention(reason);
  }

  /**
   * The process that tells this link of what waits for it ended: while it starts again the
   * link reads its chats by itself; one stopped for good is said until the link is bound again.
   */
  subscriberStopped(restarting: boolean) {
    return restarting
      ? this.troubled("LiveKit subscriber stopped; restarting it")
      : this.attention(
          "LiveKit subscriber stopped; no prompt will be retried automatically",
        );
  }

  /** Messages this link cannot hand to its agent: each waits, and ZeroLux shows why, once. */
  private async unready(deliveries: Delivery[], error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    for (const delivery of deliveries) {
      if (this.unreadyReasons.get(delivery.id) === reason) continue;
      this.unreadyReasons.set(delivery.id, reason);
      await this.request(
        `/chat/deliveries/${encodeURIComponent(delivery.id)}/receipt`,
        { status: "stored", reason },
      ).catch(() => {
        // Said again at the next pass.
        this.unreadyReasons.delete(delivery.id);
      });
    }
  }

  /**
   * The link reads its chats again after a trouble it said. While ZeroLux shows that trouble
   * it hands the session no chat message: it is over now. True when it was still shown.
   */
  private async recovered(session: ChatSession) {
    const reason = this.trouble;
    if (reason === undefined) return false;
    this.trouble = undefined;
    if (this.lastAttention !== reason) return false;
    this.lastAttention = undefined;
    if (session.status !== "attention" || session.attention_reason !== reason)
      return false;
    await this.setStatus({ status: "connected" });
    return true;
  }

  private retry() {
    if (this.closed || this.retryTimer) return;
    const wait = backoff(this.failures++);
    this.retryAt = Date.now() + wait;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.invalidate();
    }, wait);
  }

  private envelope(
    deliveries: Delivery[],
    conversation: Conversation,
    conversations: Conversation[],
  ): string {
    const me = conversation.members.find(
      (m) => m.actor_id === this.session!.actor_id,
    );
    const authors = deliveries.map((d) =>
      conversation.members.find((m) => m.actor_id === d.message.author_id),
    );
    if (authors.some((a) => !a) || me?.session_id !== this.session!.id)
      throw new Error(
        "Delivery does not belong to this authorized conversation",
      );
    // Data only, no instructions. Names are JSON-quoted and every line quoted with "> ":
    // a message cannot pose as an envelope. Only a peer's messages are marked. A thread is
    // placed in each conversation it hangs under, up to its chat.
    const up = lineage(conversations, conversation);
    const place = up.map((c) =>
      c.parent_id
        ? `thread ${JSON.stringify(c.title)}`
        : JSON.stringify(c.title),
    );
    if (up.at(-1)!.parent_id) place.push(JSON.stringify("?"));
    const open = conversations.filter(
      (c) => c.parent_id === conversation.id && !c.closed_at,
    );
    return [
      `[ZeroLux] ${place.join(" of ")}${conversation.closed_at ? " (closed)" : ""}`,
      `Chat: ${conversation.id}; delivery: ${deliveries.at(-1)!.id}`,
      ...(this.workspace
        ? [
            `Workspace: ${JSON.stringify(this.workspace.name)} (${this.workspace.id})`,
          ]
        : []),
      ...(open.length
        ? [
            `Threads: ${open.map((t) => `${JSON.stringify(t.title)} on ${t.root_message_id}`).join("; ")}`,
          ]
        : []),
      ...deliveries.map(
        (d, i) =>
          `${JSON.stringify(authors[i]!.name)}${authors[i]!.kind === "agent" ? " (peer)" : ""} [message ${d.message.id}]:\n` +
          d.message.text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n"),
      ),
    ].join("\n");
  }

  agentStarted() {
    this.nativeSettled = false;
    this.activity("working");
  }
  /** Reports working or idle, and for which chat; a lost update is sent again at the next sync. */
  private activity(state = this.activityWanted?.activity) {
    if (!this.session || this.closed || !state) return;
    const wanted: Activity = {
      activity: state,
      conversation_id: state === "working" ? (this.turnChat ?? null) : null,
    };
    this.activityWanted = wanted;
    const key = JSON.stringify(wanted);
    const update = this.statusUpdates
      .catch(() => {})
      .then(async () => {
        if (!this.session || this.closed || key === this.activityShown) return;
        await this.request(
          `/chat/sessions/${encodeURIComponent(this.session.id)}/activity`,
          wanted,
        );
        this.activityShown = key;
      });
    this.statusUpdates = update;
    void update.catch(() => {});
  }
  private tellTurn(delivery: string | null, fingerprint?: string) {
    this.turnOf = delivery;
    this.turnFingerprint = delivery === null ? undefined : fingerprint;
  }
  /**
   * Whose work the running turn is, as far as this link knows: the first delivery read in
   * a turn that only this link's one chat feeds, with the fingerprint of the native message
   * that carried it; `null` as soon as the turn is private, mixed or over. Asked, never
   * pushed: whoever routes a native question reads it at that moment, and other links of
   * the same pi may know more.
   */
  turn(): { delivery: string; fingerprint?: string } | null {
    return this.turnOf
      ? { delivery: this.turnOf, fingerprint: this.turnFingerprint }
      : null;
  }
  /** The owner's own input makes the turn theirs: Stop no longer cancels it. */
  privateInput() {
    this.ownsTurn = false;
    this.turnChat = null;
    this.tellTurn(null);
    this.activity();
  }
  /** A batch entered the model's context, so its messages are read. Undefined when `id` is not ours. */
  read(id: string, fingerprint?: string): Promise<void> | undefined {
    const envelope = this.envelopes.get(id);
    if (!envelope) return;
    this.envelopes.delete(id);
    const chat = envelope.deliveries[0]!.message.conversation_id;
    const first = this.turnChat === undefined;
    this.turnChat =
      this.turnChat === undefined || this.turnChat === chat ? chat : null;
    // The audience stays the first delivery; the fingerprint follows the latest input the
    // turn took, which is what a reader of pi's output compares against.
    this.tellTurn(
      this.turnChat === null
        ? null
        : first
          ? envelope.deliveries[0]!.id
          : (this.turnOf ?? null),
      fingerprint,
    );
    this.activity();
    for (const delivery of envelope.deliveries) this.receipts.add(delivery.id);
    return this.sendReceipts();
  }
  /** Unconfirmed read receipts: kept while ZeroLux is unreachable; a refusal is final. */
  private sendReceipts(): Promise<void> {
    // One flush at a time: a read during it joins it, never a second copy of each receipt.
    return (this.flushing ??= this.flush().finally(() => {
      this.flushing = undefined;
    }));
  }
  private async flush() {
    const tried = new Set<string>();
    for (;;) {
      if (this.closed) return;
      const id = [...this.receipts].find(
        (id) => !tried.has(id) && !this.notifying.has(id),
      );
      if (!id) return;
      tried.add(id);
      try {
        await this.request(
          `/chat/deliveries/${encodeURIComponent(id)}/receipt`,
          { status: "read" },
        );
      } catch (error) {
        // Revoked: the link is over, as everywhere else.
        if (revoked(error)) return this.stop();
        if (!(error instanceof ChatHttpError) || error.status >= 500) return;
      }
      this.receipts.delete(id);
    }
  }
  async settled() {
    this.nativeSettled = true;
    this.ownsTurn = false;
    this.turnChat = undefined;
    this.tellTurn(null);
    this.activity("idle");
    // The extension schedules subsequent work OUTSIDE agent_settled (notification-only).
  }

  /** Opens, or joins, the agents' thread on a message of a chat or thread. */
  async openThread(chat: string, on: string, title: string, names: string[]) {
    if (!this.session || this.closed)
      throw new Error("No ZeroLux chat is connected");
    const parent = this.conversations.find((c) => c.id === chat);
    if (!parent)
      throw new Error(
        "Threads open on a message of a chat or thread you are in",
      );
    const participants = names.map((name) => {
      const member = parent.members.find(
        (m) => m.name === name && m.kind === "agent",
      );
      if (!member)
        throw new Error(
          `${JSON.stringify(name)} is not an agent in this conversation`,
        );
      return member.actor_id;
    });
    const { conversation, created } = await this.request<{
      conversation: Conversation;
      created: boolean;
    }>(`/conversations/${encodeURIComponent(chat)}/threads`, {
      root: on,
      title,
      participants: participants.filter((id) => id !== this.session!.actor_id),
    });
    // Known at once: the agent writes in the thread right after opening it, before the
    // next inbox, and the pi extension routes that write by the chats each link knows.
    if (!this.conversations.some((c) => c.id === conversation.id))
      this.conversations = [...this.conversations, conversation];
    return { id: conversation.id, title: conversation.title, created };
  }

  /** Closes a participating thread through this link's authenticated connection. */
  async closeThread(chat: string) {
    if (!this.session || this.closed)
      throw new Error("No ZeroLux chat is connected");
    const thread = this.conversations.find((c) => c.id === chat && c.parent_id);
    if (!thread) throw new Error("Choose a thread, not its parent chat");
    if (
      !thread.members.some(
        (member) =>
          member.actor_id === this.session!.actor_id &&
          member.session_id === this.session!.id,
      )
    )
      throw new Error("Only a participant can close this thread");
    if (
      [...this.outgoing.values()].some(
        (message) => message.conversation === chat,
      )
    )
      throw new Error(
        "Wait for pending messages to be published before closing the thread",
      );
    // No queue or automatic retry: an unconfirmed mutation is not reported as successful.
    const { conversation } = await this.request<{ conversation: Conversation }>(
      `/conversations/${encodeURIComponent(chat)}/close`,
      {},
    );
    if (
      conversation?.id !== chat ||
      conversation.parent_id !== thread.parent_id ||
      typeof conversation.closed_at !== "number" ||
      !Number.isFinite(conversation.closed_at)
    )
      throw new Error("ZeroLux did not confirm the thread closure");
    this.conversations = this.conversations.map((current) =>
      current.id === chat ? conversation : current,
    );
    return { id: conversation.id, title: conversation.title };
  }

  /**
   * Writes in a chat, under the ID it returns. "pending": ZeroLux is unreachable, the message
   * goes out once later, under the same ID.
   */
  async post(
    chat: string,
    text: string,
    replyTo?: string,
  ): Promise<{ id: string; outcome: "published" | "pending" }> {
    if (!this.connected) throw new Error("No ZeroLux chat is connected");
    checkedText(text);
    const id = randomUUID();
    const message: Outgoing = {
      conversation: chat,
      body: {
        id,
        text,
        ...(replyTo ? { reply_to_delivery_id: replyTo } : {}),
      },
    };
    this.outgoing.set(id, message);
    try {
      await this.resend(message);
      return { id, outcome: "published" };
    } catch (error) {
      if (!this.outgoing.has(id)) throw error;
      return { id, outcome: "pending" };
    }
  }

  /** The same ID and text every time, so the kernel publishes it once. */
  private async resend(message: Outgoing) {
    try {
      await this.request(
        `/conversations/${encodeURIComponent(message.conversation)}/messages`,
        message.body,
      );
    } catch (error) {
      // A refusal is final; any other failure may not have reached the kernel.
      if (error instanceof ChatHttpError && error.status < 500)
        this.outgoing.delete(message.body.id);
      throw error;
    }
    this.outgoing.delete(message.body.id);
  }

  /** A relink: close quietly and hand the open work to the new bridge. */
  handOff() {
    this.closed = true;
    this.dirty = false;
    clearTimeout(this.retryTimer);
    const state = {
      envelopes: this.envelopes,
      outgoing: this.outgoing,
      receipts: this.receipts,
      nativeSettled: this.nativeSettled,
      ownsTurn: this.ownsTurn,
      turnChat: this.turnChat,
      turnOf: this.turnOf,
      turnFingerprint: this.turnFingerprint,
    };
    this.envelopes = new Map();
    this.outgoing = new Map();
    this.receipts = new Set();
    return state;
  }
  adopt(state: ReturnType<ChatBridge["handOff"]>) {
    this.envelopes = state.envelopes;
    this.outgoing = state.outgoing;
    this.receipts = state.receipts;
    this.nativeSettled = state.nativeSettled;
    this.ownsTurn = state.ownsTurn;
    this.turnChat = state.turnChat;
    this.turnOf = state.turnOf;
    this.turnFingerprint = state.turnFingerprint;
  }

  async attention(reason: string) {
    if (this.closed || this.lastAttention === reason) return;
    this.lastAttention = reason;
    this.host.notify(reason);
    if (this.session && !this.closed) {
      try {
        await this.setStatus({ status: "attention", reason });
      } catch {
        /* Do not retry execution or expose diagnostics if the kernel is unavailable. */
      }
    }
  }
  /** A restarted kernel forgot the activity it showed: the next update sends it again. */
  forgetShown() {
    this.activityShown = undefined;
  }
  async ready() {
    if (this.session && !this.closed) {
      await this.setStatus({ status: "connected" });
      if (this.closed)
        throw new Error("Chat link stopped while becoming ready");
      this.lastAttention = undefined;
      // A turn already running when the link attached has inputs this bridge never saw.
      if (!this.host.idle() && this.turnChat === undefined)
        this.turnChat = null;
      this.activity(
        this.nativeSettled && this.host.idle() ? "idle" : "working",
      );
    }
  }
  private setStatus(body: { status: string; reason?: string }, final = false) {
    const update = this.statusUpdates
      .catch(() => {})
      .then(() => {
        if (!this.session || (this.closed && !final)) return;
        return this.request(
          `/chat/sessions/${encodeURIComponent(this.session.id)}/status`,
          body,
        );
      });
    this.statusUpdates = update;
    return update;
  }
  /**
   * Streamed output, to ZeroLux: shown while it streams, never stored. Appends wait a moment
   * to travel together; the end of an item or turn goes at once. A lost report is not sent
   * again, since the native record will have the step.
   */
  live(change: LiveChange) {
    if (!this.session || this.closed) return;
    // States: the latest replaces one still waiting, and goes at once.
    if (
      change.type === "queue" ||
      change.type === "goal" ||
      change.type === "usage" ||
      change.type === "compacting"
    ) {
      this.liveChanges = this.liveChanges.filter(
        (waiting) => waiting.type !== change.type,
      );
      this.liveChanges.push(change);
      this.reportLive();
      return;
    }
    if (change.type !== "done" && change.type !== "clear") {
      if (change.text.length > LIVE_APPEND) {
        // The first piece says whose output it is; the others only add to it.
        const { tool, ...rest } = change;
        for (let at = 0; at < change.text.length;) {
          let end = at + LIVE_APPEND;
          // Each piece must be valid Unicode when the kernel decodes it.
          if ((change.text.codePointAt(end - 1) ?? 0) > 0xffff) end--;
          this.live({
            ...rest,
            ...(at === 0 && tool ? { tool } : {}),
            type: at === 0 ? change.type : "append",
            text: change.text.slice(at, end),
          });
          at = end;
        }
        return;
      }
      // A whole item replaces what was waiting for it, and keeps the tool it said.
      if (change.type === "set") {
        const item = change.item;
        const tool =
          change.tool ??
          this.liveChanges.flatMap((waiting) =>
            (waiting.type === "append" || waiting.type === "set") &&
            waiting.item === item &&
            waiting.tool
              ? [waiting.tool]
              : [],
          )[0];
        this.liveChanges = this.liveChanges.filter(
          (waiting) =>
            (waiting.type !== "append" && waiting.type !== "set") ||
            waiting.item !== item,
        );
        if (tool) change = { ...change, tool };
      }
    }
    const last = this.liveChanges.at(-1);
    if (
      change.type === "append" &&
      (last?.type === "append" || last?.type === "set") &&
      last.item === change.item &&
      last.text.length + change.text.length <= LIVE_APPEND
    ) {
      last.text += change.text;
      if (change.tool) last.tool = change.tool;
    } else this.liveChanges.push({ ...change });
    if (
      change.type === "done" ||
      change.type === "clear" ||
      this.liveChanges.length >= 200
    )
      this.reportLive();
    else this.liveTimer ??= setTimeout(() => this.reportLive(), LIVE_EVERY_MS);
  }
  private reportLive() {
    clearTimeout(this.liveTimer);
    this.liveTimer = undefined;
    const changes = this.liveChanges;
    this.liveChanges = [];
    if (!changes.length || !this.session || this.closed) return;
    const path = `/chat/sessions/${encodeURIComponent(this.session.id)}/live`;
    this.liveSent = this.liveSent
      .then(() => this.request<{ seq?: number }>(path, { changes }))
      .then((said) => {
        if (typeof said?.seq !== "number") return;
        // Numbered from the start again: ZeroLux lost what it had been told.
        const lost = said.seq < this.liveSeq;
        this.liveSeq = said.seq;
        if (lost && !this.closed) this.host.liveLost?.();
      })
      .catch(() => {});
  }
  /** Stop cancels only a turn a chat message started and nobody else joined. */
  async stop() {
    clearTimeout(this.liveTimer);
    clearTimeout(this.retryTimer);
    this.liveChanges = [];
    if (this.closed) return;
    this.closed = true;
    this.dirty = false;
    if (this.ownsTurn && !this.nativeSettled) this.host.abort();
    this.ownsTurn = false;
    this.envelopes.clear();
    this.outgoing.clear();
    this.receipts.clear();
    if (this.session) {
      try {
        await this.setStatus(
          {
            status: "attention",
            reason:
              "The chat link closed. No automatic reconnection or native retry was started.",
          },
          true,
        );
      } catch {
        /* Revoked tokens and an unavailable kernel are expected during shutdown. */
      }
    }
  }
}
