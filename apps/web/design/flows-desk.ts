// The Mac around the window, pressed as one does on the design's page.
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const base = `http://127.0.0.1:${process.env.PORT ?? 5192}/design`;
let bad = 0;
const page = await browser(
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
);
await page.call("Emulation.setDeviceMetricsOverride", {
  width: 1440,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
});
const inside = (frame: string) =>
  ({
    window: `document.querySelector('[data-win="zerolux"] iframe').contentDocument`,
    tray: `document.querySelector("#tray").contentDocument`,
    pill: `document.querySelector("#pill").contentDocument`,
    page: "document",
  })[frame]!;
/** Where a button is on the page, whatever frame it is in, once it is there. */
async function at(frame: string, name: string) {
  const find = `(()=>{const d=${inside(frame)};const e=[...d.querySelectorAll("button,a,[role=menuitem]")].find(e=>e.getClientRects().length&&((e.ariaLabel||e.innerText).trim().replace(/\\s+/g," ")).startsWith(${JSON.stringify(name)}));if(!e)return null;const r=e.getBoundingClientRect();const f=d.defaultView.frameElement?.getBoundingClientRect()??{x:0,y:0};const x=f.x+r.x+r.width/2,y=f.y+r.y+r.height/2;const top=document.elementFromPoint(x,y);const own=d===document?e.contains(top):top===d.defaultView.frameElement;return {x,y,own}})()`;
  for (let i = 0; i < 60; i++) {
    const spot = (await page.js(find)) as {
      x: number;
      y: number;
      own: boolean;
    };
    if (spot) {
      if (!spot.own) throw new Error(`«${name}» is covered`);
      return spot;
    }
    await Bun.sleep(100);
  }
  throw new Error(`no «${name}» in the ${frame}`);
}
const mouse = (type: string, x: number, y: number) =>
  page.call("Input.dispatchMouseEvent", {
    type,
    x,
    y,
    button: "left",
    buttons: type === "mousePressed" ? 1 : 0,
    clickCount: 1,
  });
async function press(frame: string, name: string, held = 40) {
  const { x, y } = await at(frame, name);
  await mouse("mouseMoved", x, y);
  await mouse("mousePressed", x, y);
  await Bun.sleep(held);
  await mouse("mouseReleased", x, y);
  await Bun.sleep(250);
}
async function says(frame: string, words: string, tries = 80) {
  for (let i = 0; i < tries; i++) {
    if (
      await page.js(
        `${inside(frame)}?.body?.innerText.replace(/\\s+/g," ").includes(${JSON.stringify(words)})`,
      )
    )
      return;
    await Bun.sleep(150);
  }
  throw new Error(`the ${frame} never says «${words}»`);
}
const holds = async (what: string, why: string) => {
  for (let i = 0; i < 40; i++) {
    if (await page.js(what)) return;
    await Bun.sleep(100);
  }
  throw new Error(why);
};
const shown = (id: string) => `!document.querySelector("${id}").hidden`;
async function flow(name: string, scene: string, run: () => Promise<unknown>) {
  try {
    await page.call("Page.navigate", { url: base });
    await Bun.sleep(500);
    await page.js(
      `sessionStorage.setItem("stage-home",JSON.stringify({path:"/w/hq/",light:"light",size:"mac",scenario:"full"}))`,
    );
    await page.call("Page.navigate", { url: base });
    await Bun.sleep(700);
    await press("page", scene);
    await run();
    const errs = (await page.js(
      `[...document.querySelectorAll("#desk iframe")].flatMap(f=>[...(f.contentWindow.unknownRoutes??[])])`,
    )) as string[];
    if (errs.length) throw new Error(errs.join());
    console.log("ok  ", name);
  } catch (error) {
    bad++;
    console.log("NO  ", name, "·", (error as Error).message);
    await page.shot(`${import.meta.dir}/shots/fail-desk-${bad}.png`);
  }
}

await flow(
  "tray: opens, answers a question and a request",
  "Barra dei menu",
  async () => {
    await says("tray", "Launch page copy");
    await press("tray", "January 15");
    await holds(
      `!${inside("tray")}.body.innerText.includes("Launch page copy")`,
      "the answered question stays",
    );
    await press("tray", "Allow once");
    await says("tray", "Nothing waits for you.");
    await holds(
      `document.querySelector("#mark em").hidden`,
      "the mark still says something waits",
    );
  },
);
await flow(
  "tray: a plan opens with every limit",
  "Barra dei menu",
  async () => {
    await press("tray", "Claude Max");
    await says("tray", "Week · Fable");
    await press("tray", "Claude Max");
  },
);
await flow(
  "tray: closes on its mark and elsewhere, opens a request's session",
  "Barra dei menu",
  async () => {
    await says("tray", "Launch page copy");
    await press("page", "ZeroLux");
    await holds(`!(${shown("#tray")})`, "it stays open");
    await press("page", "ZeroLux");
    await press("tray", "N Launch page copy");
    await holds(`!(${shown("#tray")})`, "it stays open over the window");
    await says("window", "nabu asks", 120);
  },
);
await flow(
  "voice: said over another app, sent, and the answer read",
  "La voce, sopra",
  async () => {
    await holds(shown("#pill"), "no voice bar");
    await says("pill", "Listening");
    await says("pill", "Try it with a longer task");
    await says("pill", "I looked at it", 160);
    await press("pill", "Quiet");
    await says("pill", "Quiet");
    await press("pill", "Resume");
    await press("pill", "Hands-free");
    await press("pill", "Voice off");
    await holds(`!(${shown("#pill")})`, "the voice bar stays");
  },
);
await flow("voice: its sign held talks again", "La voce, sopra", async () => {
  await says("pill", "I looked at it", 160);
  await press("pill", "Talk", 1200);
  await says("pill", "Good. And the phone?");
});
await flow("voice: every state looked at", "La voce, sopra", async () => {
  await says("pill", "Try it with");
  for (const [state, words] of [
    ["Pronta", "to talk"],
    ["Ascolta", "Listening"],
    ["Invia", "Try it with"],
    ["Inviato", "Try it with"],
    ["Legge", "3 waiting"],
    ["Senza agente", "Drop images"],
    ["In silenzio", "Quiet, 3 waiting"],
    ["Mani libere", "Listening"],
    ["Errore", "not allowed"],
  ] as const) {
    await press("page", state);
    await says("pill", words);
  }
});
await flow(
  "voice: in the window, whole, with its queue",
  "La voce, nella",
  async () => {
    await says("window", "Try it with a longer task");
    const row = `(()=>{const r=${inside("window")}.querySelector("[data-voice-row]")?.getBoundingClientRect();return !!r&&r.x>=0&&r.right<=${inside("window")}.defaultView.innerWidth&&r.width>500})()`;
    await holds(row, "the voice line is not whole");
    await says("window", "waiting", 160);
    await press("window", "Queue");
    await press("window", "Skip");
    await press("window", "Voice off");
    await holds(
      `!${inside("window")}.querySelector("[data-voice-row]")`,
      "the voice line stays",
    );
  },
);
await page.close();
console.log(bad ? `${bad} non riusciti` : "tutti riusciti");
process.exit(bad ? 1 : 0);
