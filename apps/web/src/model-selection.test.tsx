import { afterEach, expect, test } from "bun:test";
import { act, useState, type ReactNode } from "react";
import { testWindow } from "./test-window";
import type {
  Actor,
  AgentSettings,
  Chat,
  ChatSession,
  LiveRead,
  NewSession,
} from "@zerolux/chat";

testWindow();
const { createRoot } = await import("react-dom/client");
const {
  ApiError,
  claudeModes,
  liveNotice,
  lookWith,
  setKernelFetch,
  useChat,
  useSessionSettings,
  useSessionUsage,
} = await import("@zerolux/chat");
const { ModelSelect } = await import("./components/model-select");
const { AgentSettingsForm, StartSession } = await import("./Team");
const { ModeChip, ModelChip, useControls } = await import("./HarnessControls");
const { NewWork } = await import("./Home");
const { last } = await import("./new-work");
const { MemoryRouter } = await import("react-router");
const { ContextMeter } = await import("./Console");
type Settings = ReturnType<typeof useSessionSettings>;
let root: ReturnType<typeof createRoot> | undefined;
let settings: Settings;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setKernelFetch();
  lookWith(
    () => true,
    () => {},
  );
});

const snapshot = (model: string) => ({
  values: { model, effort: null },
  models: [{ value: "native-known", label: "Fixture", efforts: [] }],
  editable: ["model"],
});

function Probe({
  id = "a",
  picker = false,
  disabled = false,
}: {
  id?: string;
  picker?: boolean;
  disabled?: boolean;
}) {
  settings = useSessionSettings(id, "", "https://fixture.example.test");
  return picker ? (
    <ModelSelect
      value={settings.data?.values.model ?? ""}
      models={settings.data?.models ?? []}
      custom
      disabled={disabled}
      onOpen={settings.refresh}
      onChange={(model) => {
        void settings.apply({ model });
      }}
    />
  ) : null;
}

async function render(node: ReactNode) {
  if (!root) {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(node));
}

test("editing an input submits once to its own session on Enter and keeps the draft on failure", async () => {
  const { InputActions } = await import("./SessionFork");
  const id = crypto.randomUUID(),
    at = 412,
    original = crypto.randomUUID(),
    corrected = crypto.randomUUID();
  const sent: { url: string; body: unknown }[] = [];
  let refuse = true;
  setKernelFetch(async (url, init) => {
    sent.push({
      url: new URL(url, "https://fixture.invalid").pathname,
      body: JSON.parse(String(init?.body)),
    });
    return refuse
      ? Response.json({ error: "fixture" }, { status: 409 })
      : Response.json({});
  });
  function Probe() {
    const chat = useChat(false, "https://fixture.example.test");
    return (
      <InputActions
        session={id}
        input={{
          kind: "input",
          at,
          text: original,
          chat: null,
          time: null,
          key: `${at}.0`,
        }}
        busy={false}
        edit={(offset, text) => chat.editInput(id, offset, text)}
        perform={async (op) => {
          try {
            await op();
            return true;
          } catch {
            return false;
          }
        }}
      />
    );
  }
  await render(<Probe />);
  await act(async () =>
    document.querySelector<HTMLButtonElement>("button")!.click(),
  );
  const field = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      "value",
    )!.set!.call(field, corrected);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        shiftKey: true,
        bubbles: true,
      }),
    );
  });
  expect(sent).toHaveLength(0);
  const enter = () =>
    act(async () => {
      field.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  await enter();
  expect(document.querySelector("textarea")?.value).toBe(corrected);
  refuse = false;
  await enter();
  expect(sent).toEqual(
    Array.from({ length: 2 }, () => ({
      url: `/api/sessions/${id}/edit-input`,
      body: { at, text: corrected },
    })),
  );
  expect(document.querySelector("textarea")).toBeNull();
});

test("a failed stop refreshes authoritative session state without replaying the action", async () => {
  let chat!: Chat;
  function ChatProbe() {
    chat = useChat(false, "https://fixture.example.test");
    return null;
  }
  const calls: string[] = [];
  let readFails = false;
  setKernelFetch(async (url, init) => {
    const path = new URL(url).pathname;
    calls.push(`${init?.method} ${path}`);
    if (init?.method === "POST")
      return Response.json({ error: "fixture action" }, { status: 503 });
    return readFails
      ? Response.json({ error: "fixture read" }, { status: 502 })
      : Response.json({
          sessions: [{ id: "native-a", status: "stopped", seen_at: 0 }],
        });
  });
  await render(<ChatProbe />);
  for (const failedRead of [false, true]) {
    readFails = failedRead;
    calls.length = 0;
    let failure: unknown;
    await act(async () => {
      try {
        await chat.stop("native-a");
      } catch (error) {
        failure = error;
      }
    });
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 503 });
    expect(calls).toEqual([
      "POST /api/sessions/native-a/stop",
      "GET /api/sessions",
    ]);
    expect(chat.sessions.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: "native-a", status: "stopped" },
    ]);
  }
});

async function openPicker(selector = "button") {
  await act(async () =>
    document.querySelector<HTMLButtonElement>(selector)!.click(),
  );
  const input = document.querySelector<HTMLInputElement>(
    'input[role="combobox"]',
  );
  expect(input).not.toBeNull();
  return input!;
}

async function type(
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(input),
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function key(input: HTMLInputElement, key: string) {
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

test("typing and cancelling keep the model; Enter and selecting submit one confirmed change", async () => {
  let model = "native-known";
  const changes: unknown[] = [];
  setKernelFetch(async (_url, init) => {
    if (init?.method === "PATCH") {
      const change = JSON.parse(String(init.body)) as { model: string };
      changes.push(change);
      model = change.model;
    }
    return Response.json(snapshot(model));
  });
  await render(<Probe picker />);
  let input = await openPicker();
  await type(input, "native-cancelled");
  expect(changes).toHaveLength(0);
  await key(input, "Escape");
  expect(changes).toHaveLength(0);
  expect(settings.data?.values.model).toBe("native-known");

  input = await openPicker();
  await type(input, "native-new");
  expect(changes).toHaveLength(0);
  await key(input, "Enter");
  expect(changes).toEqual([{ model: "native-new" }]);
  expect(settings.data?.values.model).toBe("native-new");

  await openPicker();
  await act(async () => {
    document
      .querySelector<HTMLElement>('[role="option"][data-value="native-known"]')!
      .click();
  });
  expect(changes).toEqual([{ model: "native-new" }, { model: "native-known" }]);
  expect(settings.data?.values.model).toBe("native-known");
});

test("a concrete model stays selected when the default resolves to the same ID", async () => {
  const models = [
    {
      value: "default",
      label: "Fixture reset",
      resolved_model: "native-version",
      efforts: [],
    },
    {
      value: "family",
      label: "Fixture family",
      resolved_model: "native-version",
      efforts: [],
    },
    { value: "native-known", label: "Fixture previous", efforts: [] },
  ];
  let model = "native-known";
  let reads = 0;
  const changes: AgentSettings[] = [];
  setKernelFetch(async (_url, init) => {
    if (init?.method === "PATCH") {
      const change = JSON.parse(String(init.body)) as AgentSettings;
      changes.push(change);
      model = "native-version";
    } else reads++;
    return Response.json({ ...snapshot(model), models });
  });
  const selected = () =>
    [...document.querySelectorAll('[role="option"][data-checked="true"]')].map(
      (option) => option.getAttribute("data-value"),
    );
  const picker = <Probe id="resolved-model-choice" picker />;
  await render(picker);
  await openPicker();
  expect(selected()).toEqual(["native-known"]);
  await act(async () => {
    document
      .querySelector<HTMLElement>('[role="option"][data-value="family"]')!
      .click();
  });
  expect(changes).toEqual([{ model: "family" }]);
  expect(settings.data?.values.model).toBe("native-version");
  await openPicker();
  expect(selected()).toEqual(["family"]);
  const before = reads;
  await act(async () => settings.refresh());
  expect(reads).toBeGreaterThan(before);
  expect(selected()).toEqual(["family"]);
  await render(null);
  await render(picker);
  await openPicker();
  expect(selected()).toEqual(["family"]);
  expect(settings.data?.values.model).toBe("native-version");
  expect(changes).toEqual([{ model: "family" }]);
});

test("a confirmed model's usage updates the context meter without a new turn", async () => {
  const id = "context-change";
  const usage = {
    context_tokens: 42_000,
    context_window: 200_000,
    total_tokens: null,
    cost_usd: null,
  };
  const read = async (): Promise<LiveRead> => ({ seq: 1, items: [], usage });
  function ContextProbe() {
    const reported = useSessionUsage(id, read);
    return (
      <>
        <Probe id={id} picker />
        <ContextMeter usage={reported} />
      </>
    );
  }
  const changes: unknown[] = [];
  let model = "native-known";
  setKernelFetch(async (_url, init) => {
    if (init?.method === "PATCH") {
      const change = JSON.parse(String(init.body)) as { model: string };
      changes.push(change);
      model = change.model;
      liveNotice({
        type: "session.live",
        session_id: id,
        first: 2,
        changes: [{ type: "usage", ...usage, context_window: 1_000_000 }],
      });
    }
    return Response.json(snapshot(model));
  });
  await render(<ContextProbe />);
  const meter = () =>
    document.querySelector('[role="meter"]')?.getAttribute("aria-valuenow");
  expect(meter()).toBe("21");
  const input = await openPicker();
  await type(input, "native-new");
  expect(meter()).toBe("21");
  await key(input, "Enter");
  expect(changes).toEqual([{ model: "native-new" }]);
  expect(settings.data?.values.model).toBe("native-new");
  expect(meter()).toBe("4");
});

test("disabling an open model picker prevents both keyboard and pointer changes", async () => {
  const changes: unknown[] = [];
  setKernelFetch(async (_url, init) => {
    if (init?.method === "PATCH") changes.push(JSON.parse(String(init.body)));
    return Response.json(snapshot("native-known"));
  });
  await render(<Probe picker />);
  const input = await openPicker();
  await type(input, "native-new");
  await render(<Probe picker disabled />);
  await key(input, "Enter");
  await act(async () => {
    document
      .querySelector<HTMLElement>('[role="option"][data-value="native-new"]')!
      .click();
  });
  expect(changes).toHaveLength(0);
  expect(settings.data?.values.model).toBe("native-known");
});

test("new sessions can keep native defaults or submit a confirmed custom model", async () => {
  const started: NewSession[] = [];
  setKernelFetch(async () => Response.json(snapshot("native-known")));
  const chat = {
    createSession: async (input: NewSession) => {
      started.push(input);
      return { actor: null, session: { id: "new" } as ChatSession };
    },
  } as Chat;
  await render(
    <StartSession
      chat={chat}
      actors={[]}
      folders={[]}
      busy={false}
      perform={async (action) => {
        await action();
        return true;
      }}
      agent="none"
      heading="Fixture"
      ready={() => true}
    />,
  );
  const folder = document.querySelector<HTMLInputElement>("#start-folder")!;
  const form = document.querySelector("form")!;
  await type(folder, "/fixture/project");
  await act(async () => form.requestSubmit());
  expect(started).toHaveLength(1);
  expect(started[0]).toMatchObject({
    workspace: "/fixture/project",
    harness: "claude-code",
  });
  expect(started[0]).not.toHaveProperty("model");
  expect(started[0]).not.toHaveProperty("effort");

  await type(folder, "/fixture/project");
  const input = await openPicker("#start-model");
  await type(input, "native-new");
  expect(started).toHaveLength(1);
  await key(input, "Enter");
  expect(started).toHaveLength(1);
  await act(async () => form.requestSubmit());
  expect(started).toHaveLength(2);
  expect(started[1]).toMatchObject({
    workspace: "/fixture/project",
    model: "native-new",
  });
  expect(started[1]).not.toHaveProperty("effort");
});

const configuredAgent = {
  id: "fixture-agent",
  name: "Fixture",
  kind: "agent",
  owner_id: "fixture-owner",
  invited_by: null,
  harness: "claude-code",
  model: "fixture-model",
  effort: "high",
  permission_mode: "plan",
  approval_policy: null,
  sandbox: null,
  created_at: 0,
  archived: false,
} satisfies Actor;
const agentSnapshot = (actor: Actor) => ({
  actor,
  models: snapshot("native-known").models,
  editable: ["model", "effort", "permission_mode"],
});

test("agent settings keep reported values through a failed read, retry, and save only a confirmed model", async () => {
  let actor: Actor = configuredAgent;
  let loaded = false;
  let finish!: (response: Response) => void;
  const changes: AgentSettings[] = [];
  setKernelFetch(async () =>
    loaded
      ? Response.json(agentSnapshot(actor))
      : new Promise<Response>((resolve) => {
          finish = resolve;
        }),
  );
  await render(
    <AgentSettingsForm
      agent={configuredAgent}
      busy={false}
      save={async (change) => {
        changes.push(change);
        actor = { ...actor, ...change };
        return actor;
      }}
    />,
  );
  const model = document.querySelector<HTMLButtonElement>(
    "#agent-setting-model",
  )!;
  expect(model.textContent).toBe(configuredAgent.model);
  expect(model.disabled).toBe(true);
  expect(
    document.querySelector<HTMLSelectElement>("#agent-setting-effort")!.value,
  ).toBe("high");
  expect(
    document.querySelector<HTMLSelectElement>("#agent-setting-permission_mode")!
      .value,
  ).toBe("plan");
  await act(async () => {
    loaded = true;
    finish(Response.json({ error: "fixture" }, { status: 503 }));
  });
  expect(model.disabled).toBe(true);
  expect(model.textContent).toBe(configuredAgent.model);
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>(
        'form > div:last-child button[type="button"]',
      )!
      .click(),
  );
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(model.disabled).toBe(false);
  expect(model.textContent).toBe(configuredAgent.model);
  const input = await openPicker("#agent-setting-model");
  await type(input, "native-new");
  expect(changes).toHaveLength(0);
  await key(input, "Enter");
  expect(changes).toHaveLength(0);
  await act(async () => document.querySelector("form")!.requestSubmit());
  expect(changes).toEqual([{ model: "native-new" }]);
  expect(model.textContent).toBe("native-new");
});

test("busy agent settings preserve unknown values and prevent editing or submitting", async () => {
  const actor = { ...configuredAgent, permission_mode: "future-mode" };
  const changes: AgentSettings[] = [];
  setKernelFetch(async () => Response.json(agentSnapshot(actor)));
  await render(
    <AgentSettingsForm
      agent={actor}
      busy
      save={async (change) => {
        changes.push(change);
        return actor;
      }}
    />,
  );
  const form = document.querySelector("form")!;
  for (const control of form.querySelectorAll<
    HTMLButtonElement | HTMLSelectElement
  >("button, select"))
    expect(control.disabled).toBe(true);
  expect(
    document.querySelector<HTMLSelectElement>("#agent-setting-permission_mode")!
      .value,
  ).toBe("future-mode");
  await act(async () =>
    document.querySelector<HTMLButtonElement>("#agent-setting-model")!.click(),
  );
  expect(document.querySelector('input[role="combobox"]')).toBeNull();
  await act(async () => form.requestSubmit());
  expect(changes).toHaveLength(0);
});

const settingsSession = {
  id: "fixture-session",
  harness: "claude-code",
  status: "connected",
  activity: "idle",
} as ChatSession;

function SessionModel({
  session = settingsSession,
}: {
  session?: ChatSession;
}) {
  const controls = useControls(session);
  const [open, onOpen] = useState(false);
  return (
    <ModelChip
      session={session}
      controls={controls}
      open={open}
      onOpen={onOpen}
      harness={{
        state: undefined,
        change: async () => ({}) as never,
        page: async () => "",
      }}
    />
  );
}

test("the session's model menu accepts a Claude ID even with an empty catalog", async () => {
  let model = "registered";
  const changes: AgentSettings[] = [];
  setKernelFetch(async (_url, init) => {
    if (init?.method === "PATCH") {
      const patch = JSON.parse(String(init.body));
      changes.push(patch);
      model = patch.model;
    }
    return Response.json({ ...snapshot(model), models: [] });
  });
  await render(<SessionModel />);
  const input = await openPicker();
  await type(input, " fixture/model-v1 ");
  expect(changes).toEqual([]);
  await key(input, "Enter");
  expect(changes).toEqual([{ model: "fixture/model-v1" }]);
  expect(document.querySelector("button")?.textContent).toBe(model);
});

test("a model with more efforts than the menu's row holds offers each of them, and the one chosen is sent", async () => {
  const efforts = [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
    "persistent",
  ];
  const changes: AgentSettings[] = [];
  for (const offered of [efforts, efforts.slice(0, 5)]) {
    setKernelFetch(async (_url, init) => {
      if (init?.method === "PATCH") changes.push(JSON.parse(String(init.body)));
      return Response.json({
        values: { model: "native-known", effort: "low" },
        models: [{ value: "native-known", label: "Fixture", efforts: offered }],
        editable: ["model", "effort"],
      });
    });
    await render(
      <SessionModel
        session={{
          ...settingsSession,
          id: `e${offered.length}`,
          harness: "codex",
        }}
      />,
    );
    await openPicker();
    const list = document.querySelector<HTMLSelectElement>(
      'select[aria-label="Effort"]',
    );
    const row = document.querySelectorAll(
      '[role="radiogroup"][aria-label="Effort"] [role="radio"]',
    );
    if (offered.length > 5) {
      expect([...list!.options].map((one) => one.value)).toEqual(offered);
      expect(row).toHaveLength(0);
      await act(async () => {
        list!.value = "persistent";
        list!.dispatchEvent(new Event("change", { bubbles: true }));
      });
    } else {
      expect(list).toBeNull();
      expect(row).toHaveLength(offered.length);
    }
    await render(null);
  }
  expect(changes).toEqual([{ effort: "persistent" }]);
});

test("an effort left to the model is not shown as the list's first, which can then be chosen", async () => {
  const efforts = ["low", "medium", "high", "xhigh", "max", "ultra"];
  const changes: AgentSettings[] = [];
  setKernelFetch(async (_url, init) => {
    if (init?.method === "PATCH") changes.push(JSON.parse(String(init.body)));
    return Response.json({
      values: { model: "native-known", effort: null },
      models: [{ value: "native-known", label: "Fixture", efforts }],
      editable: ["model", "effort"],
    });
  });
  await render(
    <SessionModel
      session={{ ...settingsSession, id: "unset", harness: "codex" }}
    />,
  );
  await openPicker();
  const list = document.querySelector<HTMLSelectElement>(
    'select[aria-label="Effort"]',
  )!;
  // None of them is said to hold.
  expect(efforts).not.toContain(list.value);
  expect(
    [...list.options].filter((one) => !one.disabled).map((one) => one.value),
  ).toEqual(efforts);
  await act(async () => {
    list.value = "low";
    list.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(changes).toEqual([{ effort: "low" }]);
});

test("unlisted model IDs are unavailable for Codex and pi, and a read-only model stays unchanged", async () => {
  const changes: AgentSettings[] = [];
  for (const harness of ["codex", "pi", "claude-code"] as const) {
    const locked = harness === "claude-code";
    setKernelFetch(async (_url, init) => {
      if (init?.method === "PATCH") changes.push(JSON.parse(String(init.body)));
      return Response.json({
        ...snapshot("native-known"),
        editable: locked ? [] : ["model"],
      });
    });
    await render(
      <SessionModel session={{ ...settingsSession, id: harness, harness }} />,
    );
    const input = await openPicker();
    expect(input.disabled).toBe(locked);
    if (!locked) {
      await type(input, "fixture-not-offered");
      expect(document.querySelector('[role="option"]')).toBeNull();
    }
    await key(input, "Enter");
    await render(null);
  }
  expect(changes).toEqual([]);
});

test("the session model menu rereads an unavailable catalog without replaying a refusal", async () => {
  let available = false;
  const calls: string[] = [];
  setKernelFetch(async (_url, init) => {
    calls.push(init?.method ?? "GET");
    return available && init?.method !== "PATCH"
      ? Response.json(snapshot("native-known"))
      : Response.json({ error: "fixture" }, { status: 400 });
  });
  await render(<SessionModel />);
  const input = await openPicker();
  const retry = () =>
    act(async () =>
      document
        .querySelector<HTMLButtonElement>('[role="alert"] + button')!
        .click(),
    );
  expect(input.disabled).toBe(true);
  available = true;
  await retry();
  expect(input.disabled).toBe(false);
  await type(input, "native-new");
  await key(input, "Enter");
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  await retry();
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(calls.slice(-3)).toEqual(["GET", "PATCH", "GET"]);
  expect(calls.filter((method) => method === "PATCH")).toHaveLength(1);
});

test("the launch box retries the folder's catalog and submits an agent model override without the previous effort", async () => {
  const folder = "/fixture/project";
  const owner: Actor = {
    ...configuredAgent,
    id: configuredAgent.owner_id,
    owner_id: null,
    kind: "human",
    harness: null,
  };
  const started: NewSession[] = [];
  const calls: string[] = [];
  const continued: string[] = [];
  const chat = {
    sessions: [],
    conversations: [],
    inputAgent: async (id: string) => {
      continued.push(id);
      return { session: { id: "main" } };
    },
    createSession: async (start: NewSession) => {
      started.push(start);
      return { session: { id: "created" } };
    },
    input: async () => {},
  } as unknown as Chat;
  let available = false;
  setKernelFetch(async (url) => {
    if (!url.includes("/sessions/catalog")) return Response.json({});
    calls.push(url);
    return available
      ? Response.json({
          models: [{ value: "known", label: "Fixture", efforts: ["high"] }],
        })
      : Response.json({ error: "fixture" }, { status: 503 });
  });
  const previous = last.current();
  last.set({ with: configuredAgent.id, folder });
  await render(
    <MemoryRouter>
      <NewWork
        chat={chat}
        actors={[owner, configuredAgent]}
        owner={owner}
        owns
        busy={false}
        perform={async (work) => {
          await work();
          return true;
        }}
      />
    </MemoryRouter>,
  );
  const send = async () => {
    await type(document.querySelector("textarea")!, "test words");
    await act(async () => document.querySelector("form")!.requestSubmit());
  };
  await send();
  expect(continued).toEqual([configuredAgent.id]);
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>(
        "button:has(.lucide-sliders-horizontal)",
      )!
      .click(),
  );
  available = true;
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('[role="alert"] + button')!
      .click(),
  );
  expect(calls).toHaveLength(2);
  expect(
    new URL(calls[1]!, "https://fixture.invalid").searchParams.get("workspace"),
  ).toBe(folder);
  const picker = '[data-slot="popover-content"] [data-slot="popover-trigger"]';
  await openPicker(picker);
  await act(async () =>
    document
      .querySelector<HTMLElement>('[role="option"][data-value="known"]')!
      .click(),
  );
  const effort = document.querySelector<HTMLSelectElement>("select")!;
  await act(async () => {
    effort.value = "high";
    effort.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(effort.value).toBe("high");
  const input = await openPicker(picker);
  await type(input, "fixture/next");
  await key(input, "Enter");
  expect(started).toEqual([]);
  expect(effort.value).toBe("");
  await send();
  expect(continued).toEqual([configuredAgent.id]);
  expect(started).toEqual([
    {
      harness: "claude-code",
      workspace: folder,
      actor_id: configuredAgent.id,
      model: "fixture/next",
    },
  ]);
  await render(null);
  last.set(previous);
});

test("the Composer changes Claude permissions in place with a single settings request", async () => {
  const changes: unknown[] = [];
  let mode = "auto";
  setKernelFetch(async (url, init) => {
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      changes.push([new URL(url, "https://fixture.invalid").pathname, body]);
      mode = body.permission_mode;
    }
    return Response.json({
      ...snapshot("native-known"),
      values: { model: "native-known", permission_mode: mode },
      editable: ["permission_mode"],
    });
  });
  function Permissions() {
    const controls = useControls(settingsSession);
    const [open, onOpen] = useState(false);
    return (
      <ModeChip
        session={settingsSession}
        controls={controls}
        open={open}
        onOpen={onOpen}
      />
    );
  }
  await render(<Permissions />);
  await act(async () =>
    document.querySelector<HTMLButtonElement>("button")!.click(),
  );
  const modes = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
  ];
  const option = (mode: keyof typeof claudeModes) =>
    modes[Object.keys(claudeModes).indexOf(mode)]!;
  expect(option("auto").getAttribute("aria-checked")).toBe("true");
  await act(async () => option("bypassPermissions").click());
  expect(changes).toEqual([
    [
      `/api/sessions/${settingsSession.id}/settings`,
      { permission_mode: "bypassPermissions" },
    ],
  ]);
  expect(option("bypassPermissions").getAttribute("aria-checked")).toBe("true");
});

test("the picker keeps its confirmed value and disables controls while a change reconnects the session", async () => {
  let finish!: (response: Response) => void;
  setKernelFetch(async (_url, init) =>
    init?.method === "PATCH"
      ? new Promise<Response>((resolve) => {
          finish = resolve;
        })
      : Response.json(snapshot("native-known")),
  );
  await render(<SessionModel />);
  const input = await openPicker();
  const model = document.querySelector<HTMLButtonElement>("button")!;
  const confirmed = model.textContent;
  await type(input, "native-new");
  await key(input, "Enter");
  expect(model.textContent).toBe(confirmed);
  expect(input.disabled).toBe(true);
  await render(
    <SessionModel session={{ ...settingsSession, status: "connecting" }} />,
  );
  expect(input.isConnected).toBe(true);
  await act(async () => finish(Response.json(snapshot("native-new"))));
  expect(model.textContent).toBe("native-new");
  expect(input.disabled).toBe(true);
});

test("a stopped session's settings are changed as a running one's: only one being started again waits", async () => {
  setKernelFetch(async () => Response.json(snapshot("native-known")));
  for (const [status, waits] of [
    ["stopped", false],
    ["attention", false],
    ["connected", false],
    ["connecting", true],
  ] as const) {
    await render(<SessionModel session={{ ...settingsSession, status }} />);
    expect((await openPicker()).disabled).toBe(waits);
    await render(null);
  }
});

test("an uncertain PATCH observes actual settings once without replaying", async () => {
  const calls: string[] = [];
  let model = "native-known";
  setKernelFetch(async (_url, init) => {
    calls.push(init?.method ?? "GET");
    if (init?.method === "PATCH") {
      model = "native-new";
      return Response.json(
        { error: "Fixture unconfirmed", code: "session_settings_unconfirmed" },
        { status: 504 },
      );
    }
    return Response.json(snapshot(model));
  });
  await render(<Probe />);
  await act(async () => {
    await settings.apply({ model: "native-new" }).catch(() => {});
  });
  expect(calls).toEqual(["GET", "PATCH", "GET"]);
  expect(settings.data?.values.model).toBe("native-new");
  expect(settings.pending).toBe(false);
  expect(calls).toEqual(["GET", "PATCH", "GET"]);
});

function pendingKernel() {
  const pending: {
    url: string;
    method: string;
    finish(model: string): void;
  }[] = [];
  setKernelFetch(
    (url, init) =>
      new Promise<Response>((resolve) => {
        pending.push({
          url,
          method: init?.method ?? "GET",
          finish: (model) => resolve(Response.json(snapshot(model))),
        });
      }),
  );
  return {
    pending,
    finish: (index: number, model: string) =>
      act(async () => pending[index]!.finish(model)),
  };
}

test("returning to a session with a pending change follows that operation without sending another PATCH", async () => {
  const { pending, finish } = pendingKernel();
  await render(<Probe id="a" />);
  await finish(0, "native-a");
  let first!: Promise<unknown>;
  await act(async () => {
    first = settings.apply({ model: "native-new-a" });
  });
  await render(<Probe id="b" />);
  await finish(2, "native-b");
  let other!: Promise<unknown>;
  await act(async () => {
    other = settings.apply({ model: "native-new-b" });
  });
  await render(<Probe id="a" />);
  expect(settings.pending).toBe(true);
  let duplicate!: Promise<unknown>;
  await act(async () => {
    duplicate = settings.apply({ model: "native-new-a" });
  });
  expect(pending.map(({ method }) => method)).toEqual([
    "GET",
    "PATCH",
    "GET",
    "PATCH",
    "GET",
  ]);
  await finish(1, "native-new-a");
  await finish(4, "native-a");
  await finish(3, "native-new-b");
  await Promise.all([first, duplicate, other]);
  expect(settings.pending).toBe(false);
  expect(settings.loading).toBe(false);
  expect(settings.data?.values.model).toBe("native-new-a");
});

test("remounting a session keeps its pending operation and confirmed result", async () => {
  const { pending, finish } = pendingKernel();
  await render(<Probe />);
  await finish(0, "native-old");
  let first!: Promise<unknown>;
  await act(async () => {
    first = settings.apply({ model: "native-new" });
  });
  await render(null);
  await render(<Probe />);
  expect(settings.pending).toBe(true);
  let duplicate!: Promise<unknown>;
  await act(async () => {
    duplicate = settings.apply({ model: "native-new" });
  });
  expect(pending.map(({ method }) => method)).toEqual(["GET", "PATCH", "GET"]);
  await finish(1, "native-new");
  await finish(2, "native-old");
  await Promise.all([first, duplicate]);
  expect(settings.pending).toBe(false);
  expect(settings.loading).toBe(false);
  expect(settings.data?.values.model).toBe("native-new");
});

test("a foreground read started before a PATCH confirmation cannot undo that confirmation", async () => {
  const { pending, finish } = pendingKernel();
  let foreground = true;
  let changed = () => {};
  lookWith(
    () => foreground,
    (listener) => {
      changed = listener;
    },
  );
  await render(<Probe />);
  await finish(0, "native-old");
  let applying: Promise<unknown>;
  await act(async () => {
    applying = settings.apply({ model: "native-new" });
  });
  await act(async () => {
    foreground = false;
    changed();
  });
  expect(pending).toHaveLength(2);
  await act(async () => {
    foreground = true;
    changed();
  });
  expect(pending.map(({ method }) => method)).toEqual(["GET", "PATCH", "GET"]);
  await finish(1, "native-new");
  await applying!;
  await finish(2, "native-old");
  expect(settings.data?.values.model).toBe("native-new");
  expect(settings.loading).toBe(false);
});

test("a previous session's delayed PATCH does not invalidate the next session's read", async () => {
  const { pending, finish } = pendingKernel();
  await render(<Probe id="a" />);
  await finish(0, "native-a");
  let applying: Promise<unknown>;
  await act(async () => {
    applying = settings.apply({ model: "native-new-a" });
  });
  await render(<Probe id="b" />);
  expect(new URL(pending[2]!.url).pathname).toBe("/api/sessions/b/settings");
  await finish(1, "native-new-a");
  await applying!;
  await finish(2, "native-b");
  expect(settings.data?.values.model).toBe("native-b");
  expect(settings.loading).toBe(false);
});
