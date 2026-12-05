import {
  defineExtension,
  serve,
} from "../../../../../../packages/extension-sdk/src/index.ts";

const text = { type: "string" };
const program = {
  type: "object",
  required: ["session_id", "program"],
  properties: {
    session_id: text,
    program: text,
    args: { type: "array", items: text },
    input: text,
    env: { type: "object" },
    seconds: { type: "number" },
    access: text,
  },
};

interface Program {
  session_id: string;
  program: string;
  args?: string[];
  input?: string;
  env?: Record<string, string>;
  seconds?: number;
  access?: "read" | "write";
}

await serve(
  defineExtension({
    actions: {
      run: {
        title: "Run a program",
        description: "Runs a program in a session's folder, for who asks",
        effects: "write",
        input: program,
        run: (input: Program, context) =>
          context.sessions.run({ ...input, caller: context.caller }),
      },
      own: {
        title: "Run a program of its own",
        description: "Runs a program in a session's folder, for nobody",
        effects: "write",
        input: program,
        run: (input: Program, context) =>
          context.sessions.run({
            ...input,
            caller: { actor_id: null, session_id: null, by: "trigger:test" },
          }),
      },
      count: {
        title: "Count",
        description: "What its piece holds",
        input: { type: "object", properties: { session_id: text } },
        run: () => ({ count: 2 }),
      },
      view: {
        title: "View",
        description: "Its piece",
        run: () => ({ type: "text", text: "Runner" }),
      },
    },
    ui: [
      {
        space: "session",
        name: "panel",
        title: "Runner",
        badge: "count",
        view: { kind: "described", action: "view" },
      },
    ],
  }),
);
