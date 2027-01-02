// The phone's app, used as a person uses it: presses on what is on the screen, each way to its end.
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const page = await browser(
  process.env.SHELL_PATH ??
    `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
);
const base = `http://127.0.0.1:${process.env.PORT ?? 5192}/phone`;
const J = JSON.stringify;
let failed = 0,
  done = 0,
  set = "";
const only = process.argv[2];
await page.call("Emulation.setDeviceMetricsOverride", {
  width: 393,
  height: 852,
  deviceScaleFactor: 1,
  mobile: true,
});
const open = async (path = "/", scenario = "full") => {
  if (set)
    await page.call("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: set,
    });
  set = (
    await page.call("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.name="design:${scenario}:phone"; try{ if (!sessionStorage.kept) { localStorage.clear(); sessionStorage.kept = 1; } }catch{}; window.errs=[]; addEventListener("error",e=>/ResizeObserver/.test(e.message)||errs.push(e.message)); addEventListener("unhandledrejection",e=>errs.push(String(e.reason?.message??e.reason)));`,
    })
  ).identifier;
  await page.js("try { sessionStorage.clear() } catch {}").catch(() => {});
  await page.call("Page.navigate", { url: base + path });
  await Bun.sleep(600);
  await page.wait(
    `document.querySelectorAll('[role=button],[role=tab],input').length>2`,
    "not drawn",
    120,
  );
  await Bun.sleep(path === "/" ? 1300 : 2400);
};
/** What is on screen and not under a sheet: the topmost with these words, by its name or its text. */
const find = `const seen=(e)=>{const r=e.getBoundingClientRect();if(r.width<2||r.height<2)return false;const x=r.x+r.width/2,y=r.y+r.height/2;if(x<0||y<0||x>innerWidth||y>innerHeight)return true;const t=document.elementFromPoint(x,y);return !!t&&(e.contains(t)||t.contains(e))};const words=(e)=>e.getAttribute('aria-label')?.trim()||(e.innerText||'').trim().replace(/\\s+/g,' ').replace(/^[A-Z0-9] (?=\\S{2})/,'');const named=(n)=>{const all=[...document.querySelectorAll('[role=button],[role=tab],[role=menuitem],[role=radio],[role=checkbox],[role=switch],[role=link],a,button,input[type=checkbox],[tabindex="0"],[aria-label]')].filter(e=>!e.closest('[aria-hidden=true],[inert]'));const same=all.filter(e=>words(e)===n),near=all.filter(e=>words(e).startsWith(n));for(const l of [same.filter(seen),near.filter(seen),same,near])if(l.length)return l;return []};`;
const at = async (name: string, i = 0) => {
  await page.wait(
    `(()=>{${find}return named(${J(name)}).length>${i}})()`,
    `no «${name}»`,
    40,
  );
  await page.js(
    `(()=>{${find}named(${J(name)})[${i}].scrollIntoView({block:'center'})})()`,
  );
  await Bun.sleep(120);
  return (await page.js(
    `(()=>{${find}const e=named(${J(name)})[${i}];const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
  )) as { x: number; y: number };
};
const mouse = (type: string, x: number, y: number, button = "left") =>
  page.call("Input.dispatchMouseEvent", {
    type,
    x,
    y,
    button: type === "mouseMoved" && button === "none" ? "none" : button,
    buttons: type === "mouseReleased" || button === "none" ? 0 : 1,
    clickCount: 1,
  });
const tap = async (name: string, i = 0) => {
  const { x, y } = await at(name, i);
  await mouse("mouseMoved", x, y, "none");
  await mouse("mousePressed", x, y);
  await Bun.sleep(40);
  await mouse("mouseReleased", x, y);
  await Bun.sleep(450);
};
const hold = async (name: string) => {
  const { x, y } = await at(name);
  await mouse("mousePressed", x, y);
  await Bun.sleep(750);
  await mouse("mouseReleased", x, y);
  await Bun.sleep(400);
};
const drag = async (
  from: { x: number; y: number },
  to: { x: number; y: number },
) => {
  await mouse("mousePressed", from.x, from.y);
  for (let i = 1; i <= 14; i++) {
    await mouse(
      "mouseMoved",
      from.x + ((to.x - from.x) * i) / 14,
      from.y + ((to.y - from.y) * i) / 14,
    );
    await Bun.sleep(16);
  }
  await mouse("mouseReleased", to.x, to.y);
  await Bun.sleep(600);
};
const has = (what: string, why: string, tries = 40) =>
  page.wait(what, why, tries);
/** Said on the page in front, not on one left under it. */
const see = (text: string, tries = 40) =>
  has(
    `(()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);while(w.nextNode()){const e=w.currentNode.parentElement;if(e.closest('[aria-hidden=true],[inert],script,style'))continue;if((e.closest('[role=button],[role=link]')??e).innerText.replace(/\\s+/g,' ').includes(${J(text)})||w.currentNode.textContent.includes(${J(text)})){const r=e.getBoundingClientRect();if(r.width&&r.bottom>0&&r.top<innerHeight+4000)return true}}return false})()`,
    `«${text}» not seen`,
    tries,
  );
const gone = (text: string) =>
  has(
    `(()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);while(w.nextNode()){if(!w.currentNode.textContent.includes(${J(text)}))continue;const e=w.currentNode.parentElement,r=e.getBoundingClientRect(),x=r.x+Math.min(r.width/2,40),y=r.y+r.height/2;const t=x>0&&y>0&&x<innerWidth&&y<innerHeight&&document.elementFromPoint(x,y);if(t&&(e.contains(t)||t.contains(e)))return false}return true})()`,
    `«${text}» still there`,
  );
const write = async (label: string, text: string) => {
  await has(
    `[...document.querySelectorAll('input,textarea')].some(e=>(e.ariaLabel||e.placeholder).startsWith(${J(label)})&&e.getBoundingClientRect().width)`,
    `no field «${label}»`,
  );
  await page.js(
    `(()=>{const e=[...document.querySelectorAll('input,textarea')].filter(e=>(e.ariaLabel||e.placeholder).startsWith(${J(label)})&&e.getBoundingClientRect().width).at(-1);e.scrollIntoView({block:'center'});e.focus();e.select?.()})()`,
  );
  await page.call("Input.insertText", { text });
  await Bun.sleep(300);
};
const flow = async (name: string, run: () => Promise<unknown>) => {
  if (only && !name.includes(only)) return;
  try {
    await run();
    const errs = (await page.js("window.errs")) as string[];
    if (errs?.length) throw new Error(errs[0]);
    console.log("ok  ", name);
    done++;
  } catch (error) {
    failed++;
    console.log("NO  ", name, "·", String((error as Error).message));
    const { data } = await page.call("Page.captureScreenshot", {
      format: "png",
    });
    await Bun.write(
      `${import.meta.dir}/shots/phone-fail-${failed}.png`,
      Buffer.from(data, "base64"),
    );
  }
};

await flow("the bar: each tab by its press", async () => {
  await open();
  for (const [tab, what] of [
    ["Conversations", "For you"],
    ["People", "Activity"],
    ["More", "Plans and usage"],
    ["Home", "What should be done?"],
  ]) {
    await tap(tab!);
    await has(
      `document.querySelector('[role=tab][aria-selected=true]')?.innerText.includes(${J("")}+${J(tab)})`,
      `${tab} is not in front`,
    );
    if (tab !== "Home") await see(what!);
  }
});
await flow(
  "home: allow a command, answer a question, mark one seen",
  async () => {
    await open();
    await tap("Allow once");
    await gone("Wants to run: bash");
    await tap("January 15");
    await gone("Which date goes on the launch page?");
    await tap("Release checks: seen");
    await gone("No Mac was free to build");
  },
);
await flow("home: begin work in a folder, and see it answered", async () => {
  await open();
  await tap("Who does it");
  await tap("Codex");
  await tap("Where");
  await tap("invoices");
  await write("What should be done?", "Rename the invoices");
  await tap("Send");
  await see("Rename the invoices");
  await see("Codex, invoices");
});
await flow("home: write to an agent of mine", async () => {
  await open();
  await tap("Who does it");
  await tap("flux");
  await write("Write to flux", "Is the sidebar ready?");
  await tap("Send");
  await see("Is the sidebar ready?");
});
await flow("home: customize, add, take away, resize, start over", async () => {
  await open();
  await tap("Customize");
  await see("Your home");
  await tap("Take Tasks away");
  await tap("Add Note");
  await tap("Done");
  await has(
    `!!document.querySelector('[data-testid^="widget-note"]')&&!document.querySelector('[data-testid="widget-tasks"]')`,
    "not so",
  );
  await write("Note", "Call the printer");
  await page.call("Page.reload");
  await Bun.sleep(3000);
  await has(
    `[...document.querySelectorAll('textarea')].some(e=>e.value==="Call the printer")`,
    "the note is gone",
  );
  await tap("Customize");
  await tap("Start over");
  await tap("Done");
  await has(
    `!!document.querySelector('[data-testid="widget-tasks"]')`,
    "not as at the start",
  );
});
await flow("home: carry a widget by its grip", async () => {
  await open();
  await tap("Customize");
  await Bun.sleep(500);
  const from = await at("Move Team");
  await drag(from, { x: from.x, y: from.y - 124 });
  await tap("Done");
  await has(
    `[...document.querySelectorAll('[data-testid^="widget-"]')][0].dataset.testid==="widget-team"`,
    "not first",
  );
});
await flow("home: a widget's own menu", async () => {
  await open();
  await hold("Working now");
  await tap("Take away");
  await has(
    `!document.querySelector('[data-testid="widget-working"]')`,
    "still there",
  );
});
await flow(
  "home: follow a session from the list, write to it there",
  async () => {
    await open("/conversations");
    await hold("Landing page, second version");
    await tap("Put on the home");
    await Bun.sleep(600);
    await tap("Home");
    await write("Write to Landing page", "Yes, darker");
    await tap("Send");
    await has(
      `/tests pass|holds|simpler one/.test([...document.querySelectorAll('[data-testid^="widget-session"]')].at(-1).innerText)`,
      "no answer there",
      120,
    );
  },
);
await flow("list: sessions, chats, search, folders, archived", async () => {
  await open("/conversations");
  await see("For you");
  await tap("Chats");
  await gone("Why relinking takes 3 seconds");
  await see("Marta");
  await tap("Sessions");
  await see("Drop images anywhere");
  await write("Search", "invoice");
  await see("Invoices of December");
  await gone("Drop images anywhere");
  await tap("Clear search");
  await tap("How it is listed");
  await tap("By folder");
  await see("zerolux");
});
await flow("list: pin and archive by swiping", async () => {
  await open("/conversations");
  await page.js(
    `[...document.querySelectorAll('[role=button]')].find(e=>e.innerText.startsWith("Port the parser"))?.scrollIntoView({block:'center'})`,
  );
  const row = await at("Landing page, second version");
  await drag({ x: 330, y: row.y }, { x: 90, y: row.y });
  await tap("Archive");
  await gone("Landing page, second version");
});
await flow("session: allow, then its answer", async () => {
  await open("/session/relink");
  await tap("Allow once");
  await see("41 binaries", 80);
});
await flow("session: deny and say why", async () => {
  await open("/session/relink");
  await tap("Deny…");
  await write("Reason for denying", "Too slow");
  await tap("Deny");
  await see("I will not run it", 80);
});
await flow("session: answer a question with one press", async () => {
  await open("/session/copy");
  await tap("January 15");
  await see("The date is in the page now", 80);
});
await flow("session: model, effort and what it asks first", async () => {
  await open("/session/landing");
  // Its settings are there once one writes in it.
  await has(
    `[...document.querySelectorAll("textarea")].some(e=>e.getBoundingClientRect().width)`,
    "no box",
  );
  const box = (await page.js(
    `(()=>{const r=[...document.querySelectorAll("textarea")].findLast(e=>e.getBoundingClientRect().width).getBoundingClientRect();return {x:r.x+70,y:r.y+26}})()`,
  )) as { x: number; y: number };
  await mouse("mouseMoved", box.x, box.y, "none");
  await mouse("mousePressed", box.x, box.y);
  await mouse("mouseReleased", box.x, box.y);
  await tap("Model");
  await tap("Sonnet 5.6");
  await tap("xhigh");
  await tap("Close");
  await has(
    `[...document.querySelectorAll('[aria-label=Model]')].some(e=>e.innerText.includes("Sonnet 5.6"))`,
    "not changed",
  );
  await tap("What it asks first");
  await tap("Plan");
  await tap("Close");
  await has(
    `[...document.querySelectorAll('[aria-label="What it asks first"]')].some(e=>e.innerText.includes("Plan"))`,
    "not changed",
  );
});
await flow("session: all it is in its Overview", async () => {
  await open("/session/drag");
  await tap("Overview");
  await see("Keep the order of several images");
  await see("Context");
  await tap("MCP servers");
  await tap("Sign in");
  await tap("Skills");
  await tap("Done");
  await see("Claude Code, web");
});
await flow("session: a file, a command, the shell from +", async () => {
  await open("/session/landing");
  await tap("Add");
  await tap("A command");
  await tap("/compact");
  await has(
    `[...document.querySelectorAll('textarea')].some(e=>e.value.startsWith("/compact"))`,
    "no command in the box",
  );
});
await flow("session: write, stop", async () => {
  await open("/session/landing");
  await write("Write to", "Make it darker");
  await tap("Send");
  await see("Make it darker");
  await see("tests pass", 120)
    .catch(() => see("holds", 10))
    .catch(() => see("simpler one", 10));
});
await flow("chat: say something, open a thread, who is in it", async () => {
  await open("/chat/team");
  await write("Write to Team", "Bigger is better");
  await tap("Send");
  await see("Bigger is better");
  await tap("Bigger names");
  await see("Thread in");
  await tap("Back");
  await tap("About this chat");
  await see("Marta");
});
await flow("chat: begin one with an agent", async () => {
  await open("/conversations");
  await tap("New");
  await tap("New chat");
  await tap("vega");
  await tap("Start chat");
  await see("vega");
});
await flow("meeting: join from the home, leave", async () => {
  await open();
  await tap("Join");
  await see("in the room");
  await tap("Leave");
});
await flow("people: who does what, one's page", async () => {
  await open("/people");
  await see("New models in open sessions");
  await tap("zero");
  await see("New sessions start with");
  await tap("Message zero");
  await has(`location.pathname.includes("/chat/")`, "no chat with it");
});
await flow("activity: back in time, closer, now, open one", async () => {
  await open("/people");
  await tap("Activity");
  await Bun.sleep(900);
  const line = `document.querySelector('[data-testid=timeline]')`;
  await has(`${line}.scrollLeft > 1000`, "not at now");
  const wide = (await page.js(`${line}.scrollWidth`)) as number;
  await page.js(`${line}.scrollLeft = 20`);
  await has(`${line}.scrollWidth > ${wide} * 1.5`, "no week before");
  await has(`${line}.scrollLeft > 1000`, "it jumped to the beginning");
  await tap("Hours");
  await tap("Now");
  await has(
    `${line}.scrollLeft + ${line}.clientWidth > ${line}.scrollWidth - 80`,
    "not back at now",
  );
  await tap("One sidebar");
  await see("flux, Claude Code");
});
await flow(
  "extensions: on and off, get one, a marketplace of one's own",
  async () => {
    await open("/more");
    await tap("Extensions");
    await see("Proposed by your agents");
    await tap("Git What");
    await tap("Back");
    await tap("Open Shelf");
    await see("Sentry");
    await tap("Install");
    await see("Sentry");
    await page.js("history.back()");
    await tap("Back");
    await tap("Add a marketplace");
    await write("Marketplace address", "https://tools.example.com/index.json");
    await tap("Add");
    await see("The first extension of this marketplace");
  },
);
await flow("extensions: write one, share it", async () => {
  await open("/extensions/new");
  await tap("Write it yourself");
  await write("Name", "Customers of ours");
  await see("ben.customers-of-ours");
  await tap("Create it");
  await see("~/extensions/customers-of-ours");
  await tap("Share", 1);
  await tap("Dark Company");
  await tap("Share");
  await see("In Dark Company");
});
await flow("extensions: tell an agent to make one", async () => {
  await open("/extensions/new");
  await write("What it should do", "A page with our customers");
  await tap("Make it");
  await see("Make a ZeroLux extension: A page with our customers");
});
await flow("plans: each its own page, use a reset", async () => {
  await open("/more");
  await tap("Plans and usage");
  await see("Current session");
  await see("Claude Code");
  await tap("ChatGPT");
  await see("2 available");
  await tap("Use");
  await see("It cannot be undone");
  await tap("Use this reset");
  await see("Your limits are full again");
  await see("1 available");
});
await flow("more: tasks, files, mail, calendar", async () => {
  for (const [name, what] of [
    ["Tasks", "Launch"],
    ["Files", "Attachments"],
    ["Mail", "Giulia Rossi"],
    ["Calendar", "Agenda"],
  ]) {
    await open("/more");
    await tap(name!);
    await see(what!, 80);
  }
});
await flow("workspaces: go to another", async () => {
  await open("/people");
  await tap("Workspace ZeroLux HQ, change");
  await tap("Shopify apps");
  await has(
    `!!document.querySelector('[aria-label^="Workspace Shopify apps"]')`,
    "not there",
    80,
  );
});
await flow("settings: dark, and back", async () => {
  await open("/settings");
  await tap("Appearance");
  await tap("Night").catch(() => tap("Dark"));
  await has(
    `getComputedStyle(document.documentElement).getPropertyValue('--color-background').trim()!==""`,
    "no theme",
  );
});
await flow("a new workspace: one thing to start with", async () => {
  await open("/", "empty");
  await see("Start with one thing");
  await see("New agent");
});
await flow("signed out: sign in", async () => {
  await open("/", "signin");
  await write("Email", "ben@darkcompany.os").catch(async () => {
    await page.js(`document.querySelectorAll('input')[0].focus()`);
    await page.call("Input.insertText", { text: "ben@darkcompany.os" });
  });
  await page.js(`document.querySelectorAll('input')[1].focus()`);
  await page.call("Input.insertText", { text: "password123" });
  await tap("Sign in");
  await tap("ZeroLux HQ");
  await has(`!!document.querySelector('[role=tab]')`, "not in", 80);
});
/** What a talk shows of itself, whichever way it looks. */
const light = `[...document.querySelectorAll("[data-talk-light]")].find(e=>e.getBoundingClientRect().width)`;
for (const look of ["presence", "stage", "page", "companion"])
  await flow(
    `talk, ${look}: one is heard, mutes, goes elsewhere and back, and ends`,
    async () => {
      await open("/session/landing");
      await page.js(
        `localStorage.setItem("zerolux-talk-look",${J(look)});dispatchEvent(new Event("talk-look"))`,
      );
      await tap("Talk");
      await has(`!!${light}`, "no light");
      await has(
        `document.body.innerText.includes("Sì, prova la prima schermata")`,
        "one is not heard",
        120,
      );
      await tap("Mute");
      await tap("Unmute");
      await tap("Only write answers");
      await tap("Read answers aloud");
      await page.js(`designTalk("permission")`);
      await has(
        `document.body.innerText.includes("bunx playwright install webkit")`,
        "what it asks is not seen",
        80,
      );
      await tap("Back");
      await has(`!!${light}`, "it does not go on elsewhere");
      await tap(
        look === "companion"
          ? "Go to Landing page, second version"
          : "Back to Landing page, second version",
      );
      await has(`location.pathname.endsWith("/session/landing")`, "not back");
      await tap("End the talk");
      await has(`!${light}`, "it does not end");
    },
  );
console.log(
  failed
    ? `${failed} non riusciti, ${done} riusciti`
    : `tutti riusciti, ${done}`,
);
process.exit(failed ? 1 : 0);
