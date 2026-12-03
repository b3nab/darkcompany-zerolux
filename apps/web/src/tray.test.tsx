import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AuthConnection } from "@zerolux/chat";
import type {
  Approval,
  ChatSession,
  HostAccounts,
  PiAccount,
  Subscription,
} from "@zerolux/chat";
import { TrayPlan, TrayRequest, choicesOf, lostSignIns } from "./TrayPanel";
import type { Waiting } from "./TrayPanel";

const asking = (fields: Partial<Approval>): Approval => ({
  id: "r1",
  actor_id: "aspen",
  session_id: "s1",
  conversation_id: null,
  delivery_id: null,
  kind: "permission",
  summary: "Claude Code wants to use Bash",
  details: {},
  status: "pending",
  decision: null,
  scope: null,
  reason: null,
  answer: null,
  native_request_id: "n1",
  created_at: Date.now(),
  ...fields,
});
const waiting = (approval: Approval): Waiting => ({
  workspace: {
    profile: "p1",
    workspace: "i1",
    name: "General",
    kernel: "http://192.0.2.10:4310/w/w1",
    active: true,
    key: "p1|w1",
    page: "/w/w1",
    connection: new AuthConnection("http://192.0.2.10:4310"),
    signIn: true,
  },
  approval,
  agent: "aspen",
});
const card = (approval: Approval) =>
  renderToStaticMarkup(
    <TrayRequest
      waiting={waiting(approval)}
      focused
      answer={() => {}}
      open={() => {}}
    />,
  );

test("a permission shows what it would run, with the choices its harness offers", () => {
  const permission = asking({
    details: {
      tool: "Bash",
      input: { command: "bun run release && git push --tags" },
      scopes: ["once", "session", "always"],
    },
  });
  const shown = card(permission);
  expect(shown).toContain("bun run release &amp;&amp; git push --tags");
  expect(choicesOf(permission).map((c) => c.id)).toEqual([
    "once",
    "session",
    "always",
    "deny",
  ]);
  // A harness that offers only once: nothing wider can be chosen.
  const once = asking({ details: { tool: "Bash", input: { command: "ls" } } });
  expect(choicesOf(once).map((c) => c.id)).toEqual(["once", "deny"]);
  expect((card(once).match(/<button/g) ?? []).length).toBe(
    (shown.match(/<button/g) ?? []).length - 2,
  );
});

test("a question with one choice among its options is answered with a tap", () => {
  const question = asking({
    kind: "question",
    details: {
      questions: [
        {
          id: "q1",
          question: "Keep the old API?",
          options: [{ label: "Yes" }, { label: "No" }],
          multiple: false,
        },
      ],
    },
  });
  expect(choicesOf(question)).toEqual([
    { id: "answer:0", label: "Yes" },
    { id: "answer:1", label: "No" },
  ]);
  const shown = card(question);
  expect(shown).toContain("Yes");
  expect(shown).toContain("No");
  // Several answers at once open the app instead.
  const many = asking({
    kind: "question",
    details: {
      questions: [
        {
          id: "q1",
          question: "Which?",
          options: [{ label: "A" }],
          multiple: true,
        },
      ],
    },
  });
  expect(choicesOf(many)).toEqual([]);
});

test("a plan shows its main limit until it is opened", () => {
  const now = Date.now();
  const plan: Subscription = {
    id: "claude:owner@example.test",
    provider: "claude",
    plan: "max",
    account: null,
    allowed: true,
    limits: [
      {
        kind: "session",
        group: "session",
        label: null,
        percent: 42,
        resets_at: now + 3_600_000,
        severity: null,
        active: false,
      },
      {
        kind: "weekly_all",
        group: "weekly",
        label: null,
        percent: 61,
        resets_at: now + 86_400_000,
        severity: null,
        active: true,
      },
    ],
    extra_usage: null,
    credits: null,
    resets: null,
    updated_at: now,
    error: null,
  };
  const shown = renderToStaticMarkup(
    <TrayPlan subscription={plan} kernel="http://192.0.2.10:4310" now={now} />,
  );
  expect(shown).toContain("61%");
  expect(shown).not.toContain("42%");
});

test("each sign-in a person's running sessions on the kernel's computer wait for shows once", () => {
  const session = (fields: Partial<ChatSession>) =>
    ({
      id: "s1",
      harness: "pi",
      status: "connected",
      owner_id: "owner",
      host_id: null,
      last_error: "signed_out",
      last_error_provider: "aspen",
      ...fields,
    }) as ChatSession;
  const heard = (
    sessions: ChatSession[],
    status: PiAccount["status"] = "signed_out",
  ) => ({
    me: "owner",
    sessions,
    here: {
      host: "h1",
      accounts: {
        claude: {
          method: null,
          signed_in: false,
          email: null,
          plan: null,
          signing_in: false,
          error: null,
        },
        codex: {
          signed_in: true,
          method: "chatgpt",
          email: null,
          plan: null,
          error: null,
        },
        pi: {
          providers: [],
          accounts: [
            {
              provider: "aspen",
              name: "Aspen",
              method: "oauth",
              status,
              subscription: true,
            },
          ],
        },
      } satisfies HostAccounts,
    },
  });
  const sessions = (lost: ReturnType<typeof lostSignIns>) =>
    lost.map((one) => one.session);
  // Two sessions waiting for the same sign-in: one line, to make it from the first.
  expect(
    sessions(lostSignIns(heard([session({ id: "a" }), session({ id: "b" })]))),
  ).toEqual(["a"]);
  // Another harness's own sign-in is another line.
  expect(
    sessions(
      lostSignIns(
        heard([
          session({ id: "a" }),
          session({
            id: "c",
            harness: "claude-code",
            last_error_provider: null,
          }),
        ]),
      ),
    ),
  ).toEqual(["a", "c"]);
  // Not a stopped session's, another person's, or one on another computer.
  expect(
    lostSignIns(
      heard([
        session({ status: "stopped" }),
        session({ owner_id: "birch" }),
        session({ host_id: "h2" }),
      ]),
    ),
  ).toEqual([]);
  // Signed in again, nothing waits; nor before the accounts are read.
  expect(lostSignIns(heard([session({})], "ready"))).toEqual([]);
  expect(lostSignIns({ me: "owner", sessions: [session({})] })).toEqual([]);
});
