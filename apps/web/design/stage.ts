import { closeDesk, openDesk, type Scene } from "./desk";
import { as, functions } from "./functions";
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
/** What can be had happen in a talk, by hand. */
const talks: [string, string][] = [
  ["Parla", "speak"],
  ["Interrompila", "interrupt"],
  ["Lavora a lungo", "long"],
  ["Chiede un permesso", "permission"],
  ["Un'altra sessione ti aspetta", "other"],
  ["Microfono chiuso", "mute"],
  ["Solo scritto", "silent"],
  ["Connessione persa", "lost"],
  ["Microfono non permesso", "blocked"],
  ["Prima volta, prepara la voce", "preparing"],
];
const groups: [string, [string, string, string?][]][] = [
  [
    "Parlare con una sessione",
    [
      ["Premi Talk, e ascolta", "/w/hq/console/landing"],
      ["Con un agente, mentre lavora", "/w/hq/console/models"],
      ["Una sessione già al lavoro", "/w/hq/console/drag"],
    ],
  ],
  [
    "Fuori dalla finestra, sul Mac",
    [
      ["Barra dei menu", "desk:tray"],
      ["La voce, sopra un'altra app", "desk:voice"],
      ["La voce, nella finestra", "desk:window"],
    ],
  ],
  [
    "Rientrare nella stessa riunione",
    [
      ["Le tue riunioni", "/w/hq/meetings"],
      ["Una nuova, a parte", "/w/hq/meetings?new"],
      ["La chat di una riunione", "/w/hq/chats/meet-weekly"],
      ["Chiamare da una chat", "/w/hq/chats/team"],
    ],
  ],
  [
    "I pulsanti delle viste",
    [
      ["Una sessione", "/w/hq/console/drag"],
      ["Una sessione di un agente", "/w/hq/console/models"],
      ["Una chat e le sue discussioni", "/w/hq/chats/team"],
      ["Una discussione", "/w/hq/chats/th1"],
      ["La chiamata", "/w/hq/meetings?room=mt1&people=3"],
      ["Persone e agenti", "/w/hq/org"],
      ["Home", "/w/hq/"],
      ["Piani e uso", "/w/hq/usage"],
      ["Mail, un'estensione", "/w/hq/x/zerolux.mail/mail"],
      ["Due viste affiancate", "/w/hq/console/drag", "two"],
    ],
  ],
  ["Le sessioni", [["Tutte le funzioni degli harness", "functions"]]],
  [
    "Ogni giorno",
    [
      ["Home, da fare tua", "/w/hq/"],
      ["Nuova sessione", "/w/hq/new"],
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
      [
        "Un agente che non può rispondere",
        "/w/hq/meetings?room=mt1&people=4&out=1",
      ],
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
let wasTwo = false;
function show(clean = false) {
  sessionStorage.setItem("stage-home", JSON.stringify(state));
  document.body.classList.toggle("phone", state.size === "phone");
  document.documentElement.style.colorScheme = state.light!;
  for (const b of document.querySelectorAll<HTMLElement>(".seg button"))
    b.classList.toggle(
      "on",
      state[b.parentElement!.dataset.key!] === b.dataset.v,
    );
  scenario.value = state.scenario === "two" ? "full" : state.scenario!;
  try {
    localStorage.setItem("zerolux-theme", state.light!);
    for (const key of Object.keys(localStorage))
      if (clean && !["zerolux-theme", LOOK].includes(key))
        localStorage.removeItem(key);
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
  $(".talks").hidden = !groups[0]![1].some(([, path]) => path === state.path);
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
  frame.name = `design:${state.scenario === "two" ? "full" : state.scenario}${state.size === "mac" ? ":mac" : ":phone"}`;
  frame.src =
    state.size === "phone"
      ? onPhone(state.path!)
      : // The desktop has that list beside every page.
        state.path!.replace("/w/hq/conversations", "/w/hq/");
  old.replaceWith(frame);
  // Once the one before has gone, which keeps its own tabs as it goes.
  const two = state.scenario === "two" && state.size === "mac";
  if (two || wasTwo)
    for (const kept of [localStorage, sessionStorage])
      for (const key of Object.keys(kept))
        if (key.startsWith("zerolux-browse:hq")) kept.removeItem(key);
  wasTwo = two;
  if (two) {
    const tab = (id: string, path: string) => ({ id, paths: [path], at: 0 });
    localStorage.setItem(
      "zerolux-browse:hq",
      JSON.stringify({
        groups: [
          [tab("t1", "/console/drag"), tab("t2", "/")],
          [tab("t3", "/chats/team")],
        ],
        front: ["t1", "t3"],
        focus: 0,
        closed: [],
      }),
    );
  }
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
/** What a talk can be drawn as, and where: side by side on the same conversation. */
const figures: [string, string, string][] = [
  ["Sfera", "orb", "Quella che hai visto: la luce è una sfera viva."],
  ["1 · Vetro", "glass", "La luce chiusa in una sfera di vetro."],
  [
    "2 · Tabellone",
    "board",
    "Le palette delle stazioni: girano parola per parola, mentre la dice.",
  ],
  [
    "3 · Parole",
    "words",
    "Nessun oggetto. Più la voce è forte, più la parola pesa. Il filo sotto vibra con chi parla.",
  ],
  [
    "4 · Binario",
    "track",
    "La tua voce su un binario, la sua sull'altro. Le fermate sono ciò che ha fatto: premile.",
  ],
  [
    "5 · Segnale",
    "signal",
    "Una lampada a punti: ogni stato è un disegno, e si capisce anche senza il colore.",
  ],
];
const looks: [string, string][] = [
  ["Presenza", "presence"],
  ["Scena", "stage"],
];
const LOOK = "zerolux-talk-look";
const FIGURE = "zerolux-talk-figure";
// `/design?figure=board&look=stage#/w/…` opens on that proposal.
const asked = new URLSearchParams(location.search);
for (const [key, kept] of [
  ["look", LOOK],
  ["figure", FIGURE],
] as const) {
  const wanted = asked.get(key);
  if (wanted) localStorage.setItem(kept, wanted);
}
const lookNow = () => localStorage.getItem(LOOK) ?? "presence";
const figureNow = () =>
  figures.find(([, what]) => what === localStorage.getItem(FIGURE))?.[1] ??
  "orb";
function drawLooks() {
  for (const b of document.querySelectorAll<HTMLElement>("[data-look]"))
    b.classList.toggle("on", b.dataset.look === lookNow());
  for (const b of document.querySelectorAll<HTMLElement>("[data-figure]"))
    b.classList.toggle("on", b.dataset.figure === figureNow());
  const said = document.querySelector(".talks small");
  if (said)
    said.textContent = figures.find(([, what]) => what === figureNow())![2];
}
// Made larger or smaller in the app itself, it is so here too.
addEventListener("storage", drawLooks);
$(".talks").innerHTML =
  `<span>Proposta</span><div class="seg looks">${figures.map(([words, what]) => `<button data-figure="${what}">${words}</button>`).join("")}</div><div class="seg looks">${looks.map(([words, what]) => `<button data-look="${what}">${words}</button>`).join("")}</div><i></i><small></small><i></i><span>Fai succedere</span>${talks.map(([words, what]) => `<button data-talk="${what}">${words}</button>`).join("")}`;
const marks = { seen: "●", app: "◐", new: "○", no: "" };
const says = {
  seen: "nell'app, provata con l'harness vero",
  app: "nell'app, non ancora provata con l'harness vero",
  new: "l'harness la offre, manca nell'app",
  no: "l'harness non ce l'ha",
};
const every = functions.flatMap(([, list]) => list);
const harnesses = ["Claude Code", "Codex", "pi"];
const missing = [
  ...every.flatMap((one) =>
    one.has.flatMap((has, n) =>
      has === "new" ? [[one.what, harnesses[n]!, one.note]] : [],
    ),
  ),
  ...every
    .filter((one) => !one.phone && !one.has.includes("new"))
    .map((one) => [one.what, "iPhone", one.note]),
];
const cell = (has: keyof typeof marks) =>
  `<td class="m ${has}" title="${says[has]}" aria-label="${says[has]}">${marks[has]}</td>`;
$("#functions").innerHTML =
  `<h1>Tutte le funzioni degli harness</h1>
  <p>${every.length} funzioni di una sessione, harness per harness. Aggiornata il ${as.day} all'app ${as.app}. Provata con ${as.tried}, e un modello finto.</p>
  <ul class="key">${(["seen", "app", "new"] as const).map((has) => `<li><b class="${has}">${marks[has]}</b>${says[has]}</li>`).join("")}<li>vuoto: ${says.no}</li><li>✓ c'è anche sull'iPhone, controllato nel codice</li></ul>
  <h2>Cosa manca ancora</h2>
  <table class="left">${missing.map(([what, who, note]) => `<tr><td>${what}${note ? `<small>${note}</small>` : ""}</td><td>${who}</td></tr>`).join("")}</table>` +
  functions
    .map(
      ([title, list]) =>
        `<h2>${title}</h2><table><thead><tr><th></th><th>Dove, sul Mac</th>${[...harnesses, "iPhone"].map((name) => `<th class="m">${name}</th>`).join("")}</tr></thead>${list
          .map(
            ({ what, where, has, phone, note }) =>
              `<tr><td>${what}${note ? `<small>${note}</small>` : ""}</td><td>${where}</td>${has.map(cell).join("")}<td class="m" title="${phone ? "c'è anche sull'iPhone" : "manca sull'iPhone"}">${phone ? "✓" : "–"}</td></tr>`,
          )
          .join("")}</table>`,
    )
    .join("");
document.addEventListener("click", (event) => {
  const b = (event.target as HTMLElement).closest("button");
  if (!b) return;
  if (b.id === "again") return show(true);
  if (b.dataset.look || b.dataset.figure) {
    if (b.dataset.look) localStorage.setItem(LOOK, b.dataset.look);
    if (b.dataset.figure) localStorage.setItem(FIGURE, b.dataset.figure);
    $<HTMLIFrameElement>(".frame iframe").contentWindow?.dispatchEvent(
      new Event("talk-look"),
    );
    return drawLooks();
  }
  if (b.dataset.talk) {
    const page = $<HTMLIFrameElement>(".frame iframe").contentWindow as
      | (Window & { designTalk?: (what: string) => void })
      | null;
    page?.designTalk?.(b.dataset.talk);
    return;
  }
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
drawLooks();
