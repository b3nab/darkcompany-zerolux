import { closeDesk, openDesk, type Scene } from "./desk";
import { functions } from "./functions";
// The page around the app: which situation, on what screen, and where to go in it.
const state = {
  size: "mac",
  light: "light",
  scenario: "full",
  path: "/w/hq/",
  ...JSON.parse(sessionStorage.getItem("stage-home") ?? "{}"),
  // `/design#/w/hq/…` opens on that page.
  ...(location.hash && {
    path: decodeURIComponent(location.hash.slice(1)),
    scenario: "full",
  }),
} as Record<string, string>;
const groups: [string, [string, string, string?][]][] = [
  [
    "Fuori dalla finestra, sul Mac",
    [
      ["Barra dei menu", "desk:tray"],
      ["La voce, sopra un'altra app", "desk:voice"],
      ["La voce, nella finestra", "desk:window"],
    ],
  ],
  ["Le sessioni", [["Tutte le funzioni degli harness", "functions"]]],
  [
    "Ogni giorno",
    [
      ["Home, da fare tua", "/w/hq/"],
      ["Conversazioni (iPhone)", "/w/hq/conversations"],
      ["Attività, scorrevole nel passato", "/w/hq/org?view=activity"],
      ["Una sessione al lavoro", "/w/hq/console/drag"],
      ["Una sessione che ti suggerisce il seguito", "/w/hq/console/landing"],
      ["Lavoro finito in una riga", "/w/hq/console/sidebar"],
      ["Una richiesta da consentire", "/w/hq/console/relink"],
      ["Una domanda di un agente", "/w/hq/console/copy"],
      ["L'agente zero, la sua sessione", "/w/hq/console/models"],
      ["Una sessione finita, da leggere", "/w/hq/console/invoices"],
      ["Una sessione nel terminale", "/w/hq/console/native/nat1"],
    ],
  ],
  [
    "Quando qualcosa va male",
    [
      ["Un lavoro fallito", "/w/hq/console/release"],
      ["Accesso scaduto", "/w/hq/console/fonts", "signedout"],
      ["Computer spento", "/w/hq/console/drag", "offline"],
      ["Rete lenta", "/w/hq/", "loading"],
    ],
  ],
  [
    "La chiamata",
    [
      ["In quattro", "/w/hq/meetings?room=mt1"],
      ["Da solo, appena aperta", "/w/hq/meetings?room=mt1&people=1"],
      ["Tu e un'altra persona", "/w/hq/meetings?room=mt1&people=2"],
      ["Un agente in arrivo", "/w/hq/meetings?room=mt1&people=3&coming=1"],
      ["In nove", "/w/hq/meetings?room=mt1&people=9"],
      ["Marta mostra lo schermo", "/w/hq/meetings?room=mt1&screen=1"],
      [
        "Mano alzata, uno in silenzio",
        "/w/hq/meetings?room=mt1&hand=1&quiet=1",
      ],
    ],
  ],
  [
    "Insieme",
    [
      ["Chat di gruppo", "/w/hq/chats/team"],
      ["Un thread", "/w/hq/chats/th1"],
      ["Chat con una persona", "/w/hq/chats/dm-marta"],
      ["Nuova chat", "/w/hq/chats/new"],
      ["Dentro una riunione", "/w/hq/meetings?room=mt1"],
      ["Riunioni", "/w/hq/meetings"],
      ["Persone e agenti", "/w/hq/org"],
      ["Un altro workspace", "/w/shop/"],
      ["La pagina di un agente", "/w/hq/org?actor=zero"],
      ["Nuovo agente", "/w/hq/org/hire"],
    ],
  ],
  [
    "Il resto",
    [
      ["Tasks", "/w/hq/x/zerolux.projects/projects"],
      ["Files", "/w/hq/x/zerolux.storage/files"],
      ["Mail", "/w/hq/x/zerolux.mail/mail"],
      ["Calendar", "/w/hq/x/zerolux.mail/calendar"],
      ["Piani e uso", "/w/hq/usage"],
      ["Impostazioni", "/w/hq/settings"],
    ],
  ],
  [
    "Estensioni",
    [
      ["In questo workspace", "/w/hq/extensions"],
      ["Tutti i marketplace", "/w/hq/extensions/marketplace"],
      [
        "Il marketplace dell'azienda",
        "/w/hq/extensions/marketplace?from=https%3A%2F%2Fextensions.darkcompany.os%2Findex.json",
      ],
      ["Fatte qui, da condividere", "/w/hq/extensions/yours"],
      ["Farne una", "/w/hq/extensions/new"],
      ["La pagina di una", "/w/hq/extensions/nori.sentry"],
    ],
  ],
  [
    "All'inizio",
    [
      ["Accesso", "/", "signin"],
      ["Creare l'account", "/", "first"],
      ["Workspace nuovo, vuoto", "/w/hq/", "empty"],
      ["Tantissime sessioni", "/w/hq/", "many"],
    ],
  ],
];
/** Where the phone's app has what the desktop has at a path. */
const onPhone = (path: string): string => {
  const at = path.replace(/^\/w\/hq/, "");
  const piece = /^\/x\/([^/]+)\/(.+)$/.exec(at);
  const to = piece
    ? `/piece?extension=${piece[1]}&name=${piece[2]}&space=page`
    : at.startsWith("/console/native/")
      ? `/native/${at.slice(16)}?title=Tidy%20the%20shell%20scripts&harness=claude-code&folder=~/github/shell`
      : at.startsWith("/w/shop")
        ? "/workspaces"
        : at.startsWith("/org?actor=")
          ? `/member/${at.slice(11)}`
          : at === "/org/hire"
            ? "/session/new?agent=new"
            : at
                .replace(/^\/org/, "/people")
                .replace(/^\/console\//, "/session/")
                .replace(/^\/chats\//, "/chat/")
                .replace(/^\/extensions\/marketplace/, "/extensions/market");
  return `/phone${to || "/"}`;
};
const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const nav = $("nav"),
  scenario = $<HTMLSelectElement>("#scenario");
function show(clean = false) {
  sessionStorage.setItem("stage-home", JSON.stringify(state));
  document.body.classList.toggle("phone", state.size === "phone");
  document.documentElement.style.colorScheme = state.light!;
  for (const b of document.querySelectorAll<HTMLElement>(".seg button"))
    b.classList.toggle(
      "on",
      state[b.parentElement!.dataset.key!] === b.dataset.v,
    );
  scenario.value = state.scenario!;
  try {
    localStorage.setItem("zerolux-theme", state.light!);
    for (const key of Object.keys(localStorage))
      if (clean && key !== "zerolux-theme") localStorage.removeItem(key);
    if (clean) sessionStorage.removeItem("design-account");
  } catch {}
  // A day under way has its tabs: one pinned, one in a room, others where one left them.
  if (clean && state.scenario === "full" && state.size === "mac") {
    const tab = (id: string, path: string, pinned?: boolean) => ({
      id,
      paths: [path],
      at: 0,
      ...(pinned && { pinned }),
    });
    const open = [
      tab("t1", "/console/models", true),
      tab("t2", "/"),
      tab("t3", "/console/drag"),
      tab("t4", "/chats/team"),
      tab("t5", "/console/relink"),
    ];
    localStorage.setItem(
      "zerolux-browse:hq",
      JSON.stringify({ groups: [open], front: ["t2"], focus: 0, closed: [] }),
    );
  }
  const clock = document.querySelector("#clock")!;
  clock.textContent = new Date().toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  const table = document.querySelector<HTMLElement>("#functions")!;
  table.hidden = state.path !== "functions";
  const desk = state.path!.startsWith("desk:");
  if (desk) state.size = "mac";
  $(".frame").hidden = state.path === "functions" || desk;
  $("#desk").hidden = !desk;
  for (const b of nav.querySelectorAll<HTMLElement>("button"))
    b.classList.toggle(
      "on",
      b.dataset.path === state.path && b.dataset.scenario === state.scenario,
    );
  if (!desk) closeDesk();
  if (state.path === "functions") return;
  if (desk) {
    $<HTMLIFrameElement>(".frame iframe").src = "about:blank";
    return openDesk(state.path!.slice(5) as Scene, state.light === "dark");
  }
  const old = $(".frame iframe"),
    frame = document.createElement("iframe");
  frame.title = "ZeroLux";
  frame.name = `design:${state.scenario}${state.size === "mac" ? ":mac" : ":phone"}`;
  frame.src =
    state.size === "phone"
      ? onPhone(state.path!)
      : // The desktop has that list beside every page.
        state.path!.replace("/w/hq/conversations", "/w/hq/");
  old.replaceWith(frame);
  for (const b of nav.querySelectorAll<HTMLElement>("button"))
    b.classList.toggle(
      "on",
      b.dataset.path === state.path && b.dataset.scenario === state.scenario,
    );
}
nav.innerHTML = groups
  .map(
    ([title, list]) =>
      `<h2>${title}</h2>${list.map(([words, path, s = "full"]) => `<button data-path="${path}" data-scenario="${s}">${words}</button>`).join("")}`,
  )
  .join("");
const marks = { app: "●", new: "○", no: "" };
const says = {
  app: "già nell'app",
  new: "l'harness la offre, da collegare",
  no: "l'harness non ce l'ha",
};
$("#functions").innerHTML =
  `<p>Quello che si può fare in una sessione, harness per harness, e dove sta nel design. <b>●</b> funziona già nell'app, <b>○</b> l'harness la offre e nel design c'è, va collegata al kernel. Vuoto: quell'harness non ce l'ha.</p>` +
  functions
    .map(
      ([title, list]) =>
        `<h2>${title}</h2><table><thead><tr><th></th><th>Dove</th><th>Claude Code</th><th>Codex</th><th>pi</th></tr></thead>${list
          .map(
            ({ what, where, has }) =>
              `<tr><td>${what}</td><td>${where}</td>${has.map((one) => `<td title="${says[one]}">${marks[one]}</td>`).join("")}</tr>`,
          )
          .join("")}</table>`,
    )
    .join("");
document.addEventListener("click", (event) => {
  const b = (event.target as HTMLElement).closest("button");
  if (!b) return;
  if (b.id === "again") return show(true);
  if (b.id === "steps") {
    nav.hidden = !nav.hidden;
    return;
  }
  if (b.dataset.path)
    Object.assign(state, {
      path: b.dataset.path,
      scenario: b.dataset.scenario,
    });
  else state[b.parentElement!.dataset.key!] = b.dataset.v!;
  show(!!b.dataset.path);
});
scenario.addEventListener("change", () => {
  state.scenario = scenario.value;
  state.path =
    scenario.value === "first" || scenario.value === "signin" ? "/" : "/w/hq/";
  show(true);
});
show(true);
