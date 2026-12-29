// The Mac around the app: its menu bar with ZeroLux's mark, another app, ZeroLux's window, and
// the voice bar over them. The three pages are the app's own, and talk through here as they do
// through the desktop app.
import type { PillView } from "../src/desktop-voice";
export type Scene = "tray" | "voice" | "window";
const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
type Page = Window & { designTell?: (event: string, payload: unknown) => void };

let scene: Scene | undefined;
let front: "zerolux" | "other" = "other";
let shown: PillView | null = null;
/** A state looked at by hand, in place of the line's own. */
let looked: PillView | null = null;
let begun = false;
const page = (id: string) =>
  $<HTMLIFrameElement>(id).contentWindow as Page | null;
const WINDOW = '[data-win="zerolux"] iframe';
const tell = (id: string, event: string, payload: unknown) =>
  page(id)?.designTell?.(event, payload);

function draw() {
  for (const win of document.querySelectorAll<HTMLElement>(".win")) {
    const ahead = win.dataset.win === front;
    win.style.zIndex = ahead ? "3" : "2";
    win.classList.toggle("behind", !ahead);
  }
  $(".menubar b").textContent = front === "zerolux" ? "ZeroLux" : "Notes";
  const view = looked ?? shown;
  $("#pill").hidden = !view || front === "zerolux";
  if (view) tell("#pill", "zerolux-voice-pill", { kind: "state", state: view });
  $("#mark").classList.toggle("on", !$("#tray").hidden);
}

const act = (action: string) =>
  tell(WINDOW, "zerolux-voice", { kind: "act", action });
/** One thing said, as with the key held. */
function say() {
  act("press");
  setTimeout(() => act("release"), 1900);
}

(window as any).designHost = (from: string, command: string, args: any) => {
  if (command === "key") return void act(args.down ? "press" : "release");
  if (from === "desktop") {
    if (command === "listening" && args === "zerolux-voice" && !begun) {
      begun = true;
      if (scene !== "tray") setTimeout(say, 1200);
    }
    if (command !== "voice_line") return undefined;
    const { message } = args;
    if (message.kind === "keys") return { held: message.keys };
    if (message.kind === "mic") tell("#pill", "zerolux-voice-pill", message);
    if (message.kind === "state") {
      shown = message.on ? message.state : null;
      draw();
    }
    return {};
  }
  if (from === "pill") {
    if (command === "listening") setTimeout(draw, 0);
    if (command === "voice_pill") {
      looked = null;
      tell(WINDOW, "zerolux-voice", args.message);
      draw();
    }
    return undefined;
  }
  switch (command) {
    case "tray_resize":
      $("#tray").style.height =
        `${Math.min(args.height, $("#desk").clientHeight - 48)}px`;
      return null;
    case "tray_report":
      $("#mark em").hidden = !args.report.requests.length;
      return null;
    case "tray_hide":
      $("#tray").hidden = true;
      draw();
      return null;
    case "tray_open":
      front = "zerolux";
      $("#tray").hidden = true;
      if (args.path) $<HTMLIFrameElement>(WINDOW).src = args.path;
      draw();
      return null;
  }
  return undefined;
};

const who = {
  agent: "zero",
  harness: "pi" as const,
  title: "New models in open sessions",
};
const plain: PillView = {
  sign: "ready",
  who,
  label: "Ready",
  failed: false,
  count: 0,
  keys: "⌥⇧Space",
  quiet: false,
  handsFree: false,
  canSkip: false,
  canQuiet: false,
};
const said = "Try it with a longer task, then tell me what changed";
const states: [string, Partial<PillView>][] = [
  ["Pronta", {}],
  ["Ascolta", { sign: "hears", live: true, label: "Listening" }],
  ["Invia", { sign: "works", label: "Sending", text: said }],
  ["Inviato", { sign: "done", label: "Sent", text: said }],
  [
    "Legge",
    {
      sign: "speaks",
      label: "Speaking",
      text: "The open session offers 29 models now. The new one answered in 3.3 seconds",
      count: 3,
      canSkip: true,
      canQuiet: true,
    },
  ],
  [
    "Senza agente",
    {
      sign: "speaks",
      label: "Speaking",
      who: {
        harness: "claude-code",
        title: "Drop images anywhere in a session",
      },
      text: "The whole session takes images now: over the messages, the panel and the box",
      count: 1,
      canSkip: true,
      canQuiet: true,
    },
  ],
  ["In silenzio", { sign: "quiet", quiet: true, count: 3, canSkip: true }],
  ["Mani libere", { sign: "hears", live: true, handsFree: true }],
  [
    "Errore",
    {
      sign: "failed",
      who: undefined,
      label: "Not heard",
      failed: true,
      text: "The microphone is not allowed for ZeroLux",
    },
  ],
];
$(".states").innerHTML = states
  .map(([name], i) => `<button data-look="${i}">${name}</button>`)
  .join("");

$("#desk").addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const look = target.closest<HTMLElement>("[data-look]");
  if (look) looked = { ...plain, ...states[Number(look.dataset.look)]![1] };
  else if (target.closest("#mark")) {
    $("#tray").hidden = !$("#tray").hidden;
    if (!$("#tray").hidden) tell("#tray", "zerolux-tray-shown", null);
  } else {
    $("#tray").hidden = true;
    const win = target.closest<HTMLElement>(".win");
    if (win) front = win.dataset.win as typeof front;
  }
  event.stopPropagation();
  draw();
});
// Held anywhere, as the desktop app holds it.
for (const type of ["keydown", "keyup"] as const)
  addEventListener(type, (event) => {
    if (!scene || event.code !== "Space") return;
    if (type === "keydown" && !(event.altKey && event.shiftKey)) return;
    event.preventDefault();
    if (!event.repeat) act(type === "keydown" ? "press" : "release");
  });

export function openDesk(next: Scene, dark: boolean) {
  scene = next;
  shown = looked = null;
  begun = false;
  front = next === "window" ? "zerolux" : "other";
  $(".menubar time").textContent = new Date().toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  $("#desk").style.colorScheme = dark ? "dark" : "light";
  const load = (selector: string, kind: string, path: string) => {
    const old = $<HTMLIFrameElement>(selector);
    const made = document.createElement("iframe");
    made.id = old.id;
    made.title = old.title;
    made.hidden = old.hidden;
    made.name = `design:full:${kind}`;
    made.src = path;
    old.replaceWith(made);
  };
  load(WINDOW, "mac:desktop", "/w/hq/console/landing");
  load("#tray", "tray", "/");
  load("#pill", "pill", "/");
  $("#tray").hidden = next !== "tray";
  $(".states").hidden = next !== "voice";
  draw();
}
export function closeDesk() {
  if (!scene) return;
  scene = undefined;
  for (const frame of document.querySelectorAll<HTMLIFrameElement>(
    "#desk iframe",
  ))
    frame.src = "about:blank";
}
