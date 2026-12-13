/** The sessions an agent's session starts, follows and steers to delegate work. */
type Call = <T>(path: string, body?: unknown) => Promise<T>;

interface Session {
  id: string;
  title: string;
  harness: string;
  workspace: string;
  status: string;
  activity?: string | null;
  last_turn?: string | null;
  summary?: string | null;
}
interface Event {
  type: string;
  text?: string;
  name?: string;
  input?: unknown;
}

/**
 * What an event says in the agent's own words: its text, and the words a harness's own tool
 * carries to whoever drives the session (Codex writing to the person, Claude Code notifying
 * them), as the chat package's `saidToPerson` takes them where a session is drawn.
 */
function words(event: Event): string | undefined {
  if (event.type === "text") return event.text || undefined;
  if (
    event.type !== "tool_call" ||
    (event.name !== "send_message_to_user_async" &&
      event.name !== "PushNotification")
  )
    return undefined;
  const message = (event.input as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.trim() ? message : undefined;
}

/** A delegated session works without asking for each tool: each harness's own auto mode. */
const AUTO: Record<string, object> = {
  "claude-code": { permission_mode: "auto" },
  codex: { approval_policy: "never" },
};

/** A new session of a harness in a folder, with the work to do as its first input. */
export async function startSession(
  call: Call,
  input: {
    harness: string;
    workspace: string;
    prompt: string;
    model?: string;
    effort?: string;
  },
) {
  const { session } = await call<{ session: Session }>("/sessions", {
    harness: input.harness,
    workspace: input.workspace,
    ...AUTO[input.harness],
    ...(input.model ? { model: input.model } : {}),
    ...(input.effort ? { effort: input.effort } : {}),
  });
  await call(`/sessions/${encodeURIComponent(session.id)}/input`, {
    text: input.prompt,
  });
  return session;
}

/** Where a delegated session is, and what it last answered. */
export async function readSession(call: Call, id: string) {
  const path = `/sessions/${encodeURIComponent(id)}`;
  const { session } = await call<{ session: Session }>(path);
  const { events } = await call<{ events: Event[] }>(
    `${path}/events?before=${Number.MAX_SAFE_INTEGER}`,
  );
  const last = events.map((event) => event.type).lastIndexOf("input");
  const answer = events
    .slice(last + 1)
    .map(words)
    .filter((said) => said !== undefined)
    .join("\n\n");
  return {
    id: session.id,
    title: session.title,
    harness: session.harness,
    status: session.status,
    working: session.activity === "working",
    last_turn: session.last_turn ?? null,
    answer: answer || session.summary || "",
  };
}

/** More words for a delegated session: into its turn, after it, or instead of it. */
export async function sendSession(
  call: Call,
  id: string,
  text: string,
  mode: "steer" | "queue" | "interrupt" = "steer",
) {
  await call(`/sessions/${encodeURIComponent(id)}/input`, { text, mode });
}

/** Stops a delegated session. */
export async function stopSession(call: Call, id: string) {
  await call(`/sessions/${encodeURIComponent(id)}/stop`, {});
}
