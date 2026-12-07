import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Chat, Conversation } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  HTMLTextAreaElement: browser.HTMLTextAreaElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  Event: browser.Event,
  KeyboardEvent: browser.KeyboardEvent,
  MutationObserver: browser.MutationObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  matchMedia: browser.matchMedia.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.keys(globals).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });

const { createRoot } = await import("react-dom/client");
const { ChatComposer } = await import("./ChatView");
const { navigationBlock } = await import("./navigation-guard");
let root: ReturnType<typeof createRoot> | undefined;

async function close() {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
}
afterEach(close);
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const conversation = {
  id: "c-general",
  kind: "group",
  title: "General",
  members: [],
} as unknown as Conversation;

type Props = Parameters<typeof ChatComposer>[0];
/** The chat's box, opened as a chat opens it: what was kept is read, then shown. */
async function open(given: Pick<Props, "chat" | "kept"> & Partial<Props>) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <ChatComposer
        conversation={conversation}
        agents={[]}
        busy={false}
        perform={async (work) => {
          await work();
          return true;
        }}
        storage={storage(() => {}) as never}
        transcription={false}
        sent={() => {}}
        {...given}
      />,
    ),
  );
  await act(async () => {});
}
/**
 * Storage as the box uses it: one file at a time, each kept under its name and told of at
 * once, unless `take` throws for it; the files after that one are not tried.
 */
const storage = (take: (name: string) => void) => ({
  available: true,
  error: "",
  upload: async (
    files: File[],
    _: unknown,
    kept?: (file: { id: string; name: string }, index: number) => void,
  ) =>
    files.map((file, index) => {
      take(file.name);
      const stored = { id: `id-${file.name}`, name: file.name };
      kept?.(stored, index);
      return stored;
    }),
});
/** A chat that only takes what is sent to it. */
const taking = (messages: string[]) =>
  ({
    send: async (_: Conversation, draft: { text: string }) => {
      messages.push(draft.text);
    },
  }) as unknown as Chat;
const attached = () =>
  [...document.querySelectorAll('button[aria-label^="Remove "]')].map(
    (button) => button.getAttribute("aria-label")!.slice("Remove ".length),
  );
async function choose(...files: File[]) {
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { configurable: true, value: files });
  await act(async () =>
    input.dispatchEvent(new Event("change", { bubbles: true })),
  );
  // Kept, or not: its place has answered.
  await act(async () => {});
}
async function press(label: string) {
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
      .click(),
  );
  await act(async () => {});
}
const png = () => new File(["png"], "plan.png", { type: "image/png" });
const pdf = () => new File(["pdf"], "notes.pdf", { type: "application/pdf" });

test("files attached to a message not sent yet are kept with it, there again when the chat is opened again, and gone once the message has gone", async () => {
  // Where this browser keeps them: read when the chat opens, written at each change.
  let saved: File[] = [];
  const kept = {
    load: async () => saved,
    async save(files: File[]) {
      saved = files;
      return true;
    },
  };
  const uploaded: string[] = [];
  const messages: string[] = [];
  const given = {
    chat: taking(messages),
    kept,
    storage: storage((name) => void uploaded.push(name)) as never,
  };
  const names = () => saved.map((file) => file.name);

  await open(given);
  expect(attached()).toEqual([]);
  // Two files chosen: an image and a document.
  await choose(png(), pdf());
  expect(attached()).toEqual(["plan.png", "notes.pdf"]);
  expect(names()).toEqual(["plan.png", "notes.pdf"]);
  await close();

  // Opened again, as after a reload or another chat: they are in the card.
  await open(given);
  expect(attached()).toEqual(["plan.png", "notes.pdf"]);
  // One taken out is no longer kept.
  await press("Remove plan.png");
  expect(names()).toEqual(["notes.pdf"]);

  // Sent: the file goes to Storage, the message carries it, and nothing stays kept.
  await press("Send");
  expect(uploaded).toEqual(["notes.pdf"]);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain("zerolux:file/id-notes.pdf");
  expect(attached()).toEqual([]);
  expect(names()).toEqual([]);
  await close();

  await open(given);
  expect(attached()).toEqual([]);
});

test("what Storage does not take is said once, by the box, and the words and the file wait there until it does", async () => {
  let refuse = true;
  const messages: string[] = [];
  // As the page does: a failure it is given is the page's to say, above everything.
  const said: unknown[] = [];
  await open({
    chat: taking(messages),
    kept: { load: async () => [], save: async () => true },
    storage: storage(() => {
      if (refuse) throw new Error("fixture refusal");
    }) as never,
    perform: async (work) => {
      try {
        await work();
        return true;
      } catch (error) {
        said.push(error);
        return false;
      }
    },
  });
  const box = () => document.querySelector("textarea")!;
  const alerts = () => document.querySelectorAll("[role=alert]").length;
  await choose(pdf());
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(box(), "Read the notes");
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });

  await press("Send");
  expect(messages).toEqual([]);
  expect(said).toEqual([]);
  expect(alerts()).toBe(1);
  expect(attached()).toEqual(["notes.pdf"]);
  expect(box().value).toBe("Read the notes");

  // Sent again, and taken: nothing is said any more, and the message goes with its file.
  refuse = false;
  await press("Send");
  expect(alerts()).toBe(0);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain("Read the notes");
  expect(messages[0]).toContain("zerolux:file/id-notes.pdf");
  expect(attached()).toEqual([]);
  expect(box().value).toBe("");
});

test("a file Storage has leaves the card with its link kept in the words, so when the next is not taken, sending again sends only that one", async () => {
  let saved: File[] = [];
  const uploaded: string[] = [];
  const messages: string[] = [];
  let refused = "notes.pdf";
  await open({
    chat: taking(messages),
    kept: {
      load: async () => saved,
      async save(files: File[]) {
        saved = files;
        return true;
      },
    },
    storage: storage((name) => {
      if (name === refused) throw new Error("fixture refusal");
      uploaded.push(name);
    }) as never,
  });
  const links = (text: string) =>
    [...text.matchAll(/zerolux:file\/([^)\s]+)/g)].map(([, id]) => id);
  await choose(png(), pdf());

  // The first is in Storage, the second is not: nothing is sent yet.
  await press("Send");
  expect(uploaded).toEqual(["plan.png"]);
  expect(messages).toEqual([]);
  expect(attached()).toEqual(["notes.pdf"]);
  expect(saved.map((file) => file.name)).toEqual(["notes.pdf"]);
  expect(links(document.querySelector("textarea")!.value)).toEqual([
    "id-plan.png",
  ]);

  // Sent again: the first does not go up a second time, and one message links both.
  refused = "";
  await press("Send");
  expect(uploaded).toEqual(["plan.png", "notes.pdf"]);
  expect(messages.map(links)).toEqual([["id-plan.png", "id-notes.pdf"]]);
  expect(attached()).toEqual([]);
  expect(saved).toEqual([]);
  expect(document.querySelector("textarea")!.value).toBe("");
});

test("attached files hold the app from leaving only while nothing keeps them", async () => {
  // Their place keeps them, then no longer does: no storage in this browser, or a refusal.
  let keeps = true;
  await open({
    chat: taking([]),
    kept: { load: async () => [], save: async () => keeps },
  });
  await choose(pdf());
  expect(navigationBlock()).toBeUndefined();

  keeps = false;
  await choose(png());
  expect(navigationBlock()).toBeDefined();
  await press("Remove plan.png");
  expect(navigationBlock()).toBeDefined();
  // Nothing attached: nothing to lose.
  await press("Remove notes.pdf");
  expect(navigationBlock()).toBeUndefined();
});
