// The design's kernel: it answers what the real one answers, from memory, with made-up people and
// work. Everything a person does here changes it, as it would there. No network, no harness.
import type {
  Actor,
  Approval,
  ChatSession,
  Conversation,
  Message,
  SessionEvent,
} from "@zerolux/chat";
import { announce, line } from "./livekit";

const M = 60_000,
  H = 60 * M,
  DAY = 24 * H;
const now = () => Date.now(),
  t0 = now(),
  ago = (ms: number) => t0 - ms;
let n = 0;
const id = (p: string) =>
  `${p}-${(++n).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export type Scenario =
  | "full"
  | "many"
  | "empty"
  | "first"
  | "loading"
  | "offline"
  | "signin"
  | "signedout";

/* ---------- who ---------- */
const person = (name: string, invited = true): Actor => ({
  id: name.toLowerCase(),
  name,
  kind: "human",
  owner_id: null,
  invited_by: invited ? "ben" : null,
  harness: null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  archived: false,
  created_at: ago(90 * DAY),
});
const agent = (
  name: string,
  owner: string,
  harness: Actor["harness"],
  model: string,
  folder: string,
): Actor => ({
  ...person(name),
  kind: "agent",
  invited_by: null,
  owner_id: owner,
  harness,
  model,
  effort: "high",
  folder,
  main_session_id: null,
});

/* ---------- what a session did, in its harness's own words ---------- */
type Step = Omit<SessionEvent, "at" | "time"> & Record<string, unknown>;
class Record_ {
  events: SessionEvent[] = [];
  constructor(steps: [minutesAgo: number, Step][] = []) {
    for (const [m, step] of steps) this.add(step, ago(m * M));
  }
  get end() {
    return (this.events.length + 1) * 100;
  }
  add(step: Step, at = now()) {
    this.events.push({
      ...(step as any),
      at: this.end,
      time: new Date(at).toISOString(),
    });
  }
}
const said = (text: string): Step =>
  ({ type: "input", text, chat: null, delivery: null }) as Step;
const text = (text: string): Step => ({ type: "text", text }) as Step;
const think = (text: string): Step => ({ type: "thinking", text }) as Step;
const start = { type: "turn_started" } as Step,
  end = (status = "completed") => ({ type: "turn_ended", status }) as Step;
const tool = (
  name: string,
  input: unknown,
  output?: string,
  error = false,
): Step[] => {
  const call = id("call");
  return [
    { type: "tool_call", id: call, name, input } as Step,
    ...(output === undefined
      ? []
      : [{ type: "tool_result", id: call, output, error } as Step]),
  ];
};
const at = (m: number, ...steps: (Step | Step[])[]): [number, Step][] =>
  steps.flat().map((s) => [m, s]);

const DRAG = [
  ...at(
    31,
    said(
      "Dropping an image over the messages does nothing: it only works on the box. Make it work on the whole session.",
    ),
    start,
    think(
      "The drop is handled by the composer alone. The session view above it never listens.",
    ),
    ...tool(
      "Grep",
      { pattern: "onDrop", path: "apps/web/src" },
      "apps/web/src/components/composer.tsx:412\napps/web/src/attach.tsx:38",
    ),
  ),
  ...at(
    29,
    ...tool(
      "Read",
      { file_path: "apps/web/src/attach.tsx" },
      "export function useDrop(add: (files: File[]) => void) {\n  …\n}",
    ),
    text(
      "Only the box listens for the drop. I'll listen on the whole session and hand the files to the box, so nothing changes in how they are sent.",
    ),
  ),
  ...at(
    24,
    ...tool(
      "Edit",
      {
        file_path: "apps/web/src/Console.tsx",
        old_string:
          '    <div className="flex min-h-0 flex-1 flex-col">\n      {record}',
        new_string:
          '    <div\n      {...drop.target}\n      data-dropping={drop.over || undefined}\n      className="flex min-h-0 flex-1 flex-col"\n    >\n      {record}',
      },
      "The file has been updated.",
    ),
    ...tool(
      "Bash",
      {
        command: "bun test apps/web/src/session-images.test.tsx",
        description: "Run the images tests",
      },
      " 11 pass\n 0 fail\nRan 11 tests across 1 file. [1.24s]",
    ),
  ),
  ...at(
    22,
    text(
      "The whole session takes images now:\n\n- over the messages, the panel and the box\n- a line on the session's edge shows where they will go\n- they wait in the box, nothing is sent by itself\n\n| Where | Before | Now |\n| --- | --- | --- |\n| Messages | nothing | added |\n| Panel | opened by the browser | added |\n| Box | added | added |",
    ),
    end(),
  ),
  ...at(
    6,
    said("Good. Two images at once?"),
    start,
    think("Each file is read apart; the order must hold."),
    ...tool(
      "TodoWrite",
      {
        todos: [
          {
            content: "Listen on the whole session",
            status: "completed",
            activeForm: "Listening on the whole session",
          },
          {
            content: "Keep the order of several images",
            status: "in_progress",
            activeForm: "Keeping the order of several images",
          },
          {
            content: "Say where they will go while they are held",
            status: "pending",
            activeForm: "Saying where they will go",
          },
        ],
      },
      "Todos have been modified successfully.",
    ),
    {
      type: "tool_call",
      id: "watch",
      name: "Bash",
      input: {
        command: "bun test apps/web/src/session-images.test.tsx --watch",
        description: "Keep the images tests running",
      },
    } as unknown as Step,
  ),
];
const RELINK = at(
  9,
  said("Relinking takes 3 seconds even for one line. Why?"),
  start,
  think("Measure before changing anything."),
  ...tool(
    "shell",
    { command: ["bash", "-lc", "cargo build --timings"] },
    "    Finished `dev` profile in 3.12s",
  ),
  text(
    "Every test builds its own binary, so one changed line links 41 of them. I want to run one test alone, to see how much of the 3 seconds is the linker.",
  ),
);
const MODELS = [
  ...at(
    240,
    said(
      "New models don't show up in a session that is already open. Fix it for real.",
    ),
    start,
    ...tool("read", { path: "harnesses/pi/src/settings.ts" }, "…"),
    text(
      "pi reads its list of models as it starts, and never again. I'll have it read again when the settings open.",
    ),
    end(),
  ),
  ...at(
    16,
    said("Try it with a real pi."),
    start,
    ...tool("bash", { command: "python3 fixtures/model/real.py" }),
  ),
];
const SIDEBAR = [
  ...at(
    70,
    said("Show us the sidebar with the real numbers."),
    start,
    ...tool(
      "Write",
      {
        file_path: "design/sidebar.md",
        content: "# Sidebar\n\nOne list for everything one talks to.\n",
      },
      "ok",
    ),
  ),
  ...at(
    64,
    text(
      "It is ready to look at. The numbers come from the workspace, none is written by hand.",
    ),
    end(),
  ),
];
const INVOICES = [
  ...at(
    38,
    said(
      "Rename the invoices of December by date and client, and tell me what is missing.",
    ),
    start,
    ...tool("bash", { command: "ls ~/work/invoices | wc -l" }, "31"),
    ...tool(
      "bash",
      { command: "python3 rename.py --dry-run | tail -3" },
      "2026-12-19 Studio Verdi.pdf\n2026-12-21 Bianchi.pdf\n2026-12-23 Studio Verdi.pdf",
    ),
  ),
  ...at(
    25,
    text(
      "All 31 are renamed. Two are doubles of the same invoice, and **Rossi** has none for December, though there is one every other month.",
    ),
    end(),
  ),
];
const RELEASE = [
  ...at(
    150,
    said("Run the release checks."),
    start,
    ...tool(
      "bash",
      { command: "gh run watch 49738634445" },
      "The job was not started: no runner of the label macos-15 was available.",
      true,
    ),
  ),
  ...at(
    140,
    {
      type: "error",
      message: "No Mac was free to build. Nothing was published.",
    } as Step,
    end("error"),
  ),
];
const SIGNED = [
  ...at(200, said("Which pages still load the old fonts?"), start),
  ...at(
    199,
    {
      type: "error",
      code: "signed_out",
      provider: "anthropic",
      message: "Claude Code is signed out.",
    } as Step,
    end("error"),
  ),
];
const COPY = [
  ...at(400, said("Write the launch page: short, no promises."), start),
  ...at(
    360,
    text(
      "Three sentences and a button. Before I put it in the page I need the date.",
    ),
    ...tool("ask_user", { question: "Which date goes on the launch page?" }),
  ),
];
const short = (m: number, ask: string, answer: string) => [
  ...at(m, said(ask), start),
  ...at(m - 2, text(answer), end()),
];

/* ---------- the state ---------- */
export class Kernel {
  scenario: Scenario;
  actors: Actor[] = [];
  sessions: ChatSession[] = [];
  records = new Map<string, Record_>();
  live = new Map<string, any>();
  queues = new Map<string, any[]>();
  conversations: Conversation[] = [];
  messages = new Map<string, Message[]>();
  approvals: Approval[] = [];
  meetings: any[] = [];
  background = new Map<string, any[]>();
  onboarding = false;
  name = "ZeroLux HQ";
  began = t0;
  constructor(scenario: Scenario) {
    this.scenario = scenario;
    this.actors = [person("Ben", false)];
    this.onboarding = scenario === "first";
    if (scenario !== "empty" && scenario !== "first") this.fill();
    if (scenario === "many") this.crowd();
    if (scenario === "offline") setTimeout(() => line(false), 1500);
  }
  session(
    over: Partial<ChatSession> & Pick<ChatSession, "id" | "harness" | "title">,
    steps: [number, Step][] = [],
    live?: object,
  ) {
    const record = new Record_(steps);
    this.records.set(over.id, record);
    const last = record.events.at(-1)?.time,
      done = Date.parse(last ?? "") || t0;
    const s: ChatSession = {
      owner_id: "ben",
      shared: null,
      created: true,
      actor_id: null,
      host_id: "mac",
      native_session_id: `native-${over.id}`,
      workspace: "/Users/ben/github/zerolux",
      status: "connected",
      attention_reason: null,
      activity: "idle",
      activity_conversation_id: null,
      waiting: 0,
      origin: "owned",
      created_at:
        (record.events[0] && Date.parse(record.events[0].time!)) || t0,
      pinned_at: null,
      archived_at: null,
      budget_usd: null,
      parent_session_id: null,
      output_at: done,
      seen_at: done,
      last_turn: "completed",
      last_error: null,
      summary:
        [...record.events].reverse().find((e) => e.type === "text")?.[
          "text" as never
        ] ?? null,
      ...over,
    };
    this.sessions.push(s);
    this.live.set(s.id, {
      seq: 1,
      items: [],
      queue: [],
      usage: {
        context_tokens: 92_000,
        context_window: 200_000,
        total_tokens: 1_240_000,
        cost_usd: 4.1,
      },
      goal: null,
      compacting: false,
      ...live,
    });
    return s;
  }
  fill() {
    this.actors.push(
      person("Marta"),
      person("Luca"),
      agent(
        "zero",
        "ben",
        "pi",
        "claude-opus-5-6",
        "/Users/ben/github/zerolux",
      ),
      agent(
        "flux",
        "ben",
        "claude-code",
        "claude-opus-5-5",
        "/Users/ben/github/zerolux/apps/web",
      ),
      agent(
        "vega",
        "ben",
        "claude-code",
        "claude-opus-5-5",
        "/Users/ben/github/zerolux/apps/mobile",
      ),
      agent("nabu", "ben", "pi", "claude-sonnet-5-6", "/Users/ben/github/site"),
    );
    // A meeting of more people than the workspace has.
    const asked = new URLSearchParams(location.search);
    if (Number(asked.get("people")) > 7)
      this.actors.push(person("Sara"), person("Leo"));
    const zl = "/Users/ben/github/zerolux";
    this.session(
      {
        id: "drag",
        harness: "claude-code",
        title: "Drop images anywhere in a session",
        workspace: `${zl}/apps/web`,
        activity: "working",
        pinned_at: ago(DAY),
        budget_usd: 20,
      },
      DRAG,
      {
        items: [
          {
            id: "watch",
            within: "watch",
            kind: "output",
            text: "bun test v1.5.0\n\nsession-images.test.tsx:\n✓ one image over the messages [31ms]\n✓ two images keep their order [28ms]\n",
            tool: {
              name: "Bash",
              input: {
                command:
                  "bun test apps/web/src/session-images.test.tsx --watch",
              },
            },
          },
        ],
      },
    );
    this.queues.set("drag", [
      {
        id: "q1",
        text: "Then do the same for PDFs",
        images: [],
        created_at: ago(2 * M),
        author_id: "ben",
      },
    ]);
    this.session(
      {
        id: "relink",
        harness: "codex",
        title: "Why relinking takes 3 seconds",
        workspace: `${zl}/crates/zerolux`,
        status: "connected",
        activity: "working",
        waiting: 1,
      },
      RELINK,
    );
    const zero = this.session(
      {
        id: "models",
        harness: "pi",
        title: "New models in open sessions",
        actor_id: "zero",
        activity: "working",
      },
      MODELS,
      {
        items: [
          {
            id: "l1",
            kind: "text",
            text: "The open session offers 29 models now. The new one answered in 3.3 seconds; I am trying a longer task with it.",
          },
        ],
      },
    );
    const flux = this.session(
      {
        id: "sidebar",
        harness: "claude-code",
        title: "One sidebar",
        actor_id: "flux",
        workspace: `${zl}/apps/web`,
        seen_at: ago(66 * M),
      },
      SIDEBAR,
    );
    this.session(
      {
        id: "tabs",
        harness: "claude-code",
        title: "Check the order of the keys",
        actor_id: "flux",
        workspace: `${zl}/apps/web`,
        parent_session_id: "sidebar",
        activity: "working",
      },
      at(
        3,
        said(
          "Go through every page with the keyboard alone and list where it gets lost.",
        ),
        start,
        ...tool("Read", { file_path: "apps/web/src/shell.tsx" }, "…"),
      ),
    );
    this.session(
      {
        id: "invoices",
        harness: "pi",
        title: "Invoices of December",
        workspace: "/Users/ben/work/invoices",
        seen_at: ago(38 * M),
      },
      INVOICES,
    );
    this.session(
      {
        id: "landing",
        harness: "claude-code",
        title: "Landing page, second version",
        workspace: "/Users/ben/github/site",
      },
      short(
        85,
        "Second version of the landing page: shorter, one image, one button.",
        "I kept the headline and cut the three sections under it to one. Shall I try a darker first screen?",
      ),
    );
    this.session(
      {
        id: "phone",
        harness: "claude-code",
        title: "The phone follows the desktop",
        actor_id: "vega",
        workspace: `${zl}/apps/mobile`,
      },
      short(
        95,
        "Same names and same order as the desktop.",
        "Done on every screen. The list keeps its place when you come back to it.",
      ),
    );
    this.session(
      {
        id: "release",
        harness: "pi",
        title: "Release checks",
        actor_id: "zero",
        last_turn: "error",
        last_failure: "No Mac was free to build. Nothing was published.",
        seen_at: ago(150 * M),
      },
      RELEASE,
    );
    this.session(
      {
        id: "fonts",
        harness: "claude-code",
        title: "Old fonts still loaded",
        workspace: "/Users/ben/github/site",
        last_turn: "error",
        last_error: "signed_out",
        last_error_provider: "anthropic",
      },
      SIGNED,
    );
    const nabu = this.session(
      {
        id: "copy",
        harness: "pi",
        title: "Launch page copy",
        actor_id: "nabu",
        workspace: "/Users/ben/github/site",
        activity: "working",
        waiting: 1,
      },
      COPY,
    );
    this.session(
      {
        id: "attach",
        harness: "codex",
        title: "Attachments over 25 MB",
        workspace: `${zl}/marketplace/mail`,
      },
      short(
        310,
        "Mail refuses attachments over 25 MB. Send them in parts.",
        "Sent in parts now, and put together again on the other side. There is a test with a 60 MB file.",
      ),
    );
    this.session(
      {
        id: "tax",
        harness: "claude-code",
        title: "Questions for the accountant",
        workspace: "/Users/ben/notes",
      },
      short(
        1500,
        "What should I ask the accountant before the year ends?",
        "Seven questions, in order of urgency. The first two change what you do before December 31.",
      ),
    );
    this.session(
      {
        id: "old",
        harness: "codex",
        title: "Move the icons to one file",
        workspace: `${zl}/apps/web`,
        archived_at: ago(3 * DAY),
        status: "stopped",
      },
      short(9000, "One file for the icons.", "Moved."),
    );
    for (const [a, s] of [
      ["zero", zero],
      ["flux", flux],
      ["nabu", nabu],
    ] as const)
      this.actors.find((x) => x.id === a)!.main_session_id = s.id;
    // In the call, one whose sign-in ended and one at its plan's limit; or one that thinks.
    if (asked.has("out")) {
      Object.assign(zero, {
        activity: "idle",
        last_turn: "error",
        last_error: "signed_out",
        last_error_provider: "anthropic",
      });
      Object.assign(nabu, {
        activity: "idle",
        last_turn: "error",
        last_failure: "You've hit your limit, it resets at 9 pm",
      });
    }
    this.approvals.push(
      {
        id: "ap1",
        actor_id: null,
        session_id: "relink",
        conversation_id: null,
        delivery_id: null,
        kind: "permission",
        summary: "Run cargo test relink",
        details: {
          tool: "shell",
          input: {
            command: ["bash", "-lc", "cargo test -p zerolux --test relink"],
          },
          scopes: ["once", "session", "always"],
        },
        status: "pending",
        decision: null,
        scope: null,
        reason: null,
        answer: null,
        native_request_id: "r1",
        created_at: ago(2 * M),
      },
      {
        id: "ap2",
        actor_id: "nabu",
        session_id: "copy",
        conversation_id: null,
        delivery_id: null,
        kind: "question",
        summary: "Which date goes on the launch page?",
        details: {
          questions: [
            {
              question: "Which date goes on the launch page?",
              header: "Date",
              options: [
                {
                  label: "January 15",
                  description: "Two weeks to try it with customers",
                },
                { label: "February 2", description: "With the phone app" },
              ],
              multiSelect: false,
            },
          ],
        },
        status: "pending",
        decision: null,
        scope: null,
        reason: null,
        answer: null,
        native_request_id: "r2",
        created_at: ago(12 * M),
      },
    );
    this.background.set("drag", [
      {
        id: "bg1",
        session_id: "drag",
        command: "bun run dev",
        folder: `${zl}/apps/web`,
        status: "running",
        exit_code: null,
        started_at: ago(40 * M),
        ended_at: null,
        told_at: null,
        error: null,
      },
    ]);
    const chat = (
      cid: string,
      kind: Conversation["kind"],
      title: string,
      members: string[],
      lines: [number, string, string, string?][],
      over: Partial<Conversation> = {},
    ) => {
      const list: Message[] = lines.map(([m, author_id, words], i) => ({
        id: `${cid}-m${i + 1}`,
        conversation_id: cid,
        seq: i + 1,
        author_id,
        text: words,
        reply_to_delivery_id: null,
        created_at: ago(m * M),
        deliveries: members
          .filter(
            (x) =>
              x !== author_id &&
              this.actors.find((a) => a.id === x)?.kind === "agent",
          )
          .map(
            (x) =>
              ({
                id: `${cid}-d${i}-${x}`,
                actor_id: x,
                status: "read",
                last_error: null,
              }) as Message["deliveries"][number],
          ),
      }));
      this.messages.set(cid, list);
      const last = list.at(-1);
      this.conversations.push({
        id: cid,
        kind,
        title,
        paused: false,
        members: members.map((m) => ({
          actor_id: m,
          session_id:
            this.actors.find((a) => a.id === m)?.main_session_id ?? null,
        })),
        last_seq: list.length,
        read_seq: list.length,
        parent_id: null,
        root_message_id: null,
        closed_at: null,
        last_message: last
          ? {
              author_id: last.author_id,
              text: last.text,
              created_at: last.created_at,
            }
          : null,
        ...over,
      });
    };
    chat(
      "team",
      "group",
      "Team",
      ["ben", "marta", "luca", "zero", "flux", "vega", "nabu"],
      [
        [
          190,
          "marta",
          "The launch page needs the real numbers. Who can get them?",
        ],
        [
          188,
          "nabu",
          "Here they are, from last night's run:\n\n| Check | Result |\n| --- | --- |\n| Tests | 843 pass |\n| Cold start | 1.4 s |",
        ],
        [186, "ben", "Good. @flux, show us the new sidebar with these."],
        [
          64,
          "flux",
          "Here is the sidebar, with the numbers in place. I left the old one beside it, so you can compare.",
        ],
        [20, "marta", "Much calmer. Can the names be a little bigger?"],
      ],
      { read_seq: 3 },
    );
    chat(
      "launch",
      "group",
      "Launch",
      ["ben", "marta", "luca", "nabu"],
      [
        [300, "luca", "Two customers want in from the first week."],
        [
          298,
          "nabu",
          "I'll write to them both today, and tell you what they answer.",
        ],
      ],
    );
    chat(
      "dm-marta",
      "dm",
      "Marta",
      ["ben", "marta"],
      [[45, "marta", "Can you look at the icon with me?"]],
      { read_seq: 0 },
    );
    chat(
      "dm-luca",
      "dm",
      "Luca",
      ["ben", "luca"],
      [
        [1600, "luca", "The contract is signed."],
        [1590, "ben", "Great news."],
      ],
    );
    chat(
      "dm-zero",
      "dm",
      "zero",
      ["ben", "zero"],
      [
        [500, "ben", "Tell me when the release is out."],
        [499, "zero", "I will."],
      ],
    );
    chat(
      "th1",
      "thread",
      "Bigger names",
      ["ben", "marta", "flux", "vega"],
      [
        [62, "marta", "The names look small on my screen."],
        [
          60,
          "vega",
          "On the phone they are already bigger. I'll match the desktop.",
        ],
        [58, "flux", "Both use the same size now."],
      ],
      { parent_id: "team", root_message_id: "team-m4" },
    );
    chat(
      "meet",
      "meeting",
      "Launch check",
      ["ben", "marta", "zero", "nabu"],
      [[10, "nabu", "I put the date in the page while you talk."]],
      { parent_id: null },
    );
    chat(
      "meet-weekly",
      "meeting",
      "Weekly sync",
      ["ben", "marta", "luca", "zero"],
      [[26 * 60, "zero", "The three things we agreed on are in Tasks."]],
      { parent_id: null },
    );
    chat(
      "meet-store",
      "meeting",
      "Store launch",
      ["ben", "luca", "nabu"],
      [[3 * 24 * 60, "luca", "Thanks, I'll send the photos tonight."]],
      { parent_id: null },
    );
    const others = Number(asked.get("people") ?? 4) - 1;
    this.meetings = [
      {
        id: "mt1",
        title: "Launch check",
        conversation_id: "team",
        chat_id: "meet",
        started_by: "marta",
        started_at: ago(12 * M),
        ended_at: null,
        participants: ["marta", "zero", "nabu"].slice(0, others),
        invited: [
          ...["zero", "nabu"].slice(0, Math.max(0, others - 1)),
          ...(asked.has("coming") ? ["vega"] : []),
        ],
      },
    ];
  }
  /** A meeting's own conversation, as it begins: whoever calls, and who its chat had. */
  chat(title: string, from?: Conversation) {
    const c = {
      id: crypto.randomUUID(),
      kind: "meeting",
      title,
      paused: false,
      members: from
        ? from.members.map((m) => ({ ...m }))
        : [{ actor_id: "ben", session_id: null }],
      last_seq: 0,
      read_seq: 0,
      parent_id: null,
      root_message_id: null,
      closed_at: null,
      last_message: null,
    } as unknown as Conversation;
    this.messages.set(c.id, []);
    this.conversations.push(c);
    return c;
  }
  crowd() {
    const words = [
        "Search in the history",
        "Faster first screen",
        "Import the catalogue",
        "Totals in the checkout",
        "Reply to the reviews",
        "Dark theme for the store",
        "Refunds by the rules",
        "Which books have no cover",
        "Weekly numbers",
        "Clean the old branches",
        "Names of the plans",
        "Test on Windows",
      ],
      where = [
        "github/zerolux",
        "github/site",
        "github/shop",
        "work/books",
        "notes",
      ],
      hs = ["claude-code", "codex", "pi"] as const;
    for (let i = 0; i < 64; i++)
      this.session(
        {
          id: `x${i}`,
          harness: hs[i % 3]!,
          title: `${words[i % words.length]}${i >= words.length ? `, part ${Math.floor(i / words.length) + 1}` : ""}`,
          workspace: `/Users/ben/${where[i % 5]}`,
          activity: i % 13 === 0 ? "working" : "idle",
          ...(i % 9 === 0 ? { seen_at: 1 } : {}),
        },
        short(
          130 + i * i * 7,
          "Look into it.",
          "Done, with a test. One thing is left for you to choose.",
        ),
      );
    for (const [i, title] of [
      "Design",
      "Customers",
      "Hiring",
      "Money",
      "Everyone",
      "Reading",
    ].entries())
      this.conversations.push({
        id: `g${i}`,
        kind: "group",
        title,
        paused: i === 3,
        members: [
          { actor_id: "ben", session_id: null },
          { actor_id: "marta", session_id: null },
        ],
        last_seq: 1,
        read_seq: i % 2,
        parent_id: null,
        root_message_id: null,
        closed_at: null,
        last_message: {
          author_id: "marta",
          text: "See you there.",
          created_at: ago((i + 2) * 5 * H),
        },
      });
  }
  /* ---------- what changes ---------- */
  tail(sid: string, change: Partial<ChatSession> = {}) {
    const s = this.sessions.find((x) => x.id === sid)!;
    Object.assign(s, change);
    announce({
      type: "session.output",
      session_id: sid,
      end: this.records.get(sid)!.end,
      output_at: s.output_at,
      last_turn: s.last_turn,
      summary: s.summary,
    });
    announce({ type: "session.changed", session_id: sid });
  }
  answer(sid: string, words: string, work: Step[] = []) {
    const record = this.records.get(sid)!,
      live = this.live.get(sid);
    this.tail(sid, {
      activity: "working",
      output_at: now(),
      status: "connected",
    });
    setTimeout(() => {
      for (const s of work) record.add(s);
      this.tail(sid, { output_at: now() });
    }, 900);
    const parts = words.split(" "),
      item = id("t");
    const say = (changes: object[]) => {
      announce({
        type: "session.live",
        session_id: sid,
        first: live.seq + 1,
        changes,
      });
      live.seq += changes.length;
    };
    const typing = setInterval(() => {
      const more = parts.splice(0, 3).join(" ") + (parts.length ? " " : ""),
        shown = live.items.find((x: any) => x.id === item);
      if (shown) shown.text += more;
      else live.items = [{ id: item, kind: "text", text: more }];
      say([{ type: "append", item, kind: "text", text: more }]);
      if (parts.length) return;
      clearInterval(typing);
      record.add(text(words));
      record.add(end());
      live.items = [];
      say([{ type: "done", item }, { type: "clear" }]);
      this.tail(sid, {
        activity: "idle",
        output_at: now(),
        last_turn: "completed",
        summary: words,
      });
    }, 160);
  }
  post(cid: string, author: string, words: string, mid = id("m")) {
    const list = this.messages.get(cid) ?? this.messages.set(cid, []).get(cid)!,
      c = this.conversations.find((x) => x.id === cid)!;
    const m: Message = {
      id: mid,
      conversation_id: cid,
      seq: c.last_seq + 1,
      author_id: author,
      text: words,
      reply_to_delivery_id: null,
      created_at: now(),
      deliveries: c.members
        .filter(
          (x) =>
            x.actor_id !== author &&
            this.actors.find((a) => a.id === x.actor_id)?.kind === "agent",
        )
        .map(
          (x) =>
            ({
              id: id("d"),
              actor_id: x.actor_id,
              status: "read",
              last_error: null,
            }) as Message["deliveries"][number],
        ),
    };
    list.push(m);
    c.last_seq = m.seq;
    c.last_message = {
      author_id: author,
      text: words,
      created_at: m.created_at,
    };
    if (author === "ben") c.read_seq = m.seq;
    announce({
      type: "message.created",
      conversation_id: cid,
      message_id: m.id,
      seq: m.seq,
    });
    return m;
  }
}
