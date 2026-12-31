// What each harness holds, as it would say it: made up, but with the parts and the names the
// harnesses' own interfaces have (Claude Agent SDK, Codex app-server, pi RPC).
import type {
  HarnessChange,
  HarnessState,
} from "../../../packages/bridge/src/harness-state";

const skill = (name: string, about: string, on = true, fixed = false) => ({
  name,
  about,
  on,
  ...(fixed && { fixed }),
});
const servers = (): HarnessState["servers"] =>
  (
    [
      { name: "linear", status: "connected", tools: 23 },
      { name: "playwright", status: "connected", tools: 22 },
      { name: "sentry", status: "needs-auth", tools: 0 },
      { name: "postgres", status: "off", tools: 9 },
    ] as const
  ).map((one) => ({ ...one, can: ["switch", "sign-in", "again"] }));
const context = (messages: number): HarnessState["context"] => [
  { name: "Messages", tokens: messages, kind: "used" },
  { name: "Built-in tools", tokens: 14_200, kind: "used" },
  { name: "MCP tools", tokens: 6_400, kind: "used" },
  { name: "Instructions", tokens: 4_800, kind: "used" },
  { name: "Skills", tokens: 1_900, kind: "used" },
  { name: "System", tokens: 3_100, kind: "used" },
];
const claude = (): HarnessState => ({
  version: "2.4.71",
  folders: [],
  aside: true,
  shell: true,
  context: context(61_600),
  servers: servers(),
  skills: [
    skill("unslop", "Interfaces with a character of their own", true, true),
    skill("ui-ux-pro-max", "Design systems and guidelines", true, true),
    skill("react-bits", "Components and effects", true, true),
    skill("release-notes", "Notes from the commits", true, true),
  ],
  agents: [
    { name: "Explore", about: "Looks through the code, changes nothing" },
    { name: "Plan", about: "Prepares the steps" },
    { name: "code-reviewer", about: "Reads a change as a reviewer" },
  ],
  memory: [
    { path: "~/.claude/CLAUDE.md", tokens: 1_200 },
    { path: "CLAUDE.md", tokens: 3_600 },
  ],
  hooks: [
    { when: "After an edit", command: "bun x oxfmt" },
    { when: "At the end", command: "bun run typecheck" },
  ],
  ways: [
    {
      key: "fast",
      label: "Fast",
      about: "Same model, answers sooner, costs more",
      value: false,
      near: true,
    },
    {
      key: "thinking",
      label: "Thinking",
      about: "Reasons before it answers",
      value: true,
      near: true,
    },
    {
      key: "style",
      label: "Answers",
      about: "Its output style",
      value: "default",
      options: {
        default: "Default",
        explanatory: "Explanatory",
        learning: "Learning",
      },
    },
    {
      key: "auto_compact",
      label: "Compact when full",
      about: "Summarizes older work by itself",
      value: true,
    },
  ],
  next: null,
});
const codex = (): HarnessState => ({
  version: "0.177.1",
  shell: true,
  // Codex says how full it is, not with what.
  context: [],
  servers: servers().slice(0, 3),
  skills: [
    skill("unslop", "Interfaces with a character of their own"),
    skill("imagegen", "Makes images"),
    skill("gh-fix-ci", "Repairs a failing check"),
    skill("spreadsheets", "Reads and writes tables", false),
  ],
  agents: [],
  memory: [
    { path: "~/.codex/AGENTS.md", tokens: 900 },
    { path: "AGENTS.md", tokens: 3_900 },
  ],
  hooks: [{ when: "At the end", command: "bun run check" }],
  ways: [
    {
      key: "fast",
      label: "Fast",
      about: "Answers sooner, uses the plan faster",
      value: false,
      near: true,
    },
    {
      key: "reviewer",
      label: "Who answers its requests",
      about: "You, or a reviewer that lets safe ones through",
      value: "user",
      options: { user: "You", auto: "Automatic review" },
    },
    {
      key: "summary",
      label: "Reasoning shown",
      about: "How much of its thinking it writes",
      value: "auto",
      options: {
        auto: "Auto",
        concise: "Concise",
        detailed: "Detailed",
        none: "None",
      },
    },
  ],
  next: null,
});
const pi = (): HarnessState => ({
  version: "1.11.0",
  context: [],
  exports: true,
  shell: true,
  servers: servers().slice(0, 1),
  skills: [
    skill("find-skills", "Finds skills to install", true, true),
    skill("unslop", "Interfaces with a character of their own", true, true),
  ],
  agents: [],
  memory: [
    { path: "~/.pi/agent/AGENTS.md", tokens: 700 },
    { path: "AGENTS.md", tokens: 3_900 },
  ],
  hooks: [],
  ways: [
    {
      key: "auto_compact",
      label: "Compact when full",
      about: "Summarizes older work by itself",
      value: true,
    },
    {
      key: "auto_retry",
      label: "Try again after an error",
      about: "When its provider does not answer",
      value: true,
    },
    {
      key: "steering",
      label: "Words sent while it works",
      about: "All at once, or one after another",
      value: "one-at-a-time",
      options: { "one-at-a-time": "One at a time", all: "All together" },
    },
  ],
  next: null,
});
const made = new Map<string, HarnessState>();
export function harnessOf(sid: string, harness: string): HarnessState {
  let state = made.get(sid);
  if (!state) {
    state = harness === "codex" ? codex() : harness === "pi" ? pi() : claude();
    if (sid === "landing") state.next = "Yes, try a darker first screen";
    if (sid === "invoices") {
      state.branches = [{ at: 100, now: 2, of: 2 }];
    }
    made.set(sid, state);
  }
  return state;
}
export function changeHarness(sid: string, harness: string, to: HarnessChange) {
  const was = harnessOf(sid, harness);
  const next: HarnessState = {
    ...was,
    servers: was.servers.map((one) =>
      !("server" in to) || one.name !== to.server
        ? one
        : to.to === "off"
          ? { ...one, status: "off" }
          : {
              ...one,
              status: "connected",
              tools: one.tools || 14,
              error: undefined,
            },
    ),
    skills: was.skills.map((one) =>
      "skill" in to && one.name === to.skill ? { ...one, on: to.on } : one,
    ),
    folders: "folder" in to ? [...(was.folders ?? []), to.folder] : was.folders,
    branches:
      "branch" in to
        ? was.branches?.map((one) =>
            one.at === to.branch.at ? { ...one, now: to.branch.to } : one,
          )
        : was.branches,
    aside: "aside" in to ? false : was.aside,
    beside:
      "stop" in to
        ? was.beside?.filter((one) => one.id !== to.stop)
        : was.beside,
    ways: was.ways.map((one) =>
      "way" in to && one.key === to.way ? { ...one, value: to.value } : one,
    ),
  };
  made.set(sid, next);
  return next;
}
/** Its commands, as each harness lists them. */
export const commandsOf = (sid: string, harness: string) => {
  const own: Record<string, [string, string, string?][]> = {
    "claude-code": [
      ["review", "Review the changes", "what to look at"],
      ["security-review", "Look for weak points in the changes"],
      ["compact", "Summarize the older work", "what to keep"],
      ["init", "Write its instructions for this folder"],
      ["context", "What fills its context"],
      ["goal", "Work until something is true", "what must be true"],
      ["loop", "Do it again every so often", "every, what"],
      ["batch", "Split a large change among agents", "what"],
    ],
    codex: [
      ["review", "Review the changes, a branch or a commit", "what to look at"],
      ["plan", "Plan before doing", "what"],
      ["goal", "Work until something is true", "what must be true"],
      ["init", "Write its instructions for this folder"],
    ],
    pi: [
      ["tree", "Go back to a point and take another way"],
      ["name", "Name the session", "name"],
      ["export", "Save the session as a page"],
    ],
  };
  const sign = harness === "codex" ? "$" : harness === "pi" ? "/skill:" : "/";
  return [
    ...own[harness]!.map(([name, description, argument_hint]) => ({
      name,
      description,
      argument_hint: argument_hint ?? null,
      invoke: `/${name}`,
    })),
    ...harnessOf(sid, harness)
      .skills.filter((one) => one.on)
      .map((one) => ({
        name: one.name,
        description: one.about,
        argument_hint: null,
        invoke: `${sign}${one.name}`,
      })),
  ];
};
