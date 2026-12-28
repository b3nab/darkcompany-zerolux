// The basic flows, done as a person does them: clicks and keys on the app itself, each to its end.
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const page = await browser(
    `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
  ),
  base = `http://127.0.0.1:${process.env.PORT ?? 5191}`;
let set = "",
  failed = 0;
const only = process.argv[2];
const open = async (path: string, scenario = "full", size = [1440, 900]) => {
  await page.call("Emulation.setDeviceMetricsOverride", {
    width: size[0],
    height: size[1],
    deviceScaleFactor: 1,
    mobile: size[0]! < 700,
  });
  if (set)
    await page.call("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: set,
    });
  set = (
    await page.call("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.name="design:${scenario}"; try{ if (!sessionStorage.kept) { localStorage.clear(); if (${!!process.env.ICONS}) localStorage.setItem("zerolux-bar", '"icons"'); sessionStorage.kept = 1; } }catch{}; window.errs=[]; addEventListener("error",e=>errs.push(e.message));`,
    })
  ).identifier;
  await page.js("try { sessionStorage.clear() } catch {}").catch(() => {});
  await page.call("Page.navigate", { url: base + path });
  await Bun.sleep(500);
  await page.wait(
    `!!document.querySelector('button[aria-label="Ben"], input, textarea')`,
    "not drawn",
    80,
  );
  await Bun.sleep(700);
};
const J = JSON.stringify;
const all = `const vis=(e)=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};const named=(n)=>[...document.querySelectorAll('button,a,[role=menuitem],[role=option],[role=menuitemradio],[role=menuitemcheckbox],[role=tab],label,summary')].filter(vis).filter(e=>(e.getAttribute('aria-label')||e.innerText||'').trim().replace(/\\s+/g,' ').replace(/^.{1,2} /,'').startsWith(n)||(e.getAttribute('aria-label')||e.innerText||'').trim().replace(/^\\d\\s+/,'').startsWith(n));`;
const click = async (name: string) => {
  await page.wait(
    `(()=>{${all}return named(${J(name)}).length>0})()`,
    `no «${name}»`,
    25,
  );
  const at = (await page.js(
    `(()=>{${all}const e=named(${J(name)})[0];e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
  )) as any;
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
    await page.call("Input.dispatchMouseEvent", {
      type,
      ...at,
      button: type === "mouseMoved" ? "none" : "left",
      clickCount: 1,
    });
  await Bun.sleep(300);
};
const write = async (label: string, text: string) => {
  await page.js(
    `(()=>{const e=[...document.querySelectorAll('textarea,input')].find(e=>(e.getAttribute('aria-label')||e.labels?.[0]?.innerText||e.placeholder||'').startsWith(${J(label)}));e.focus()})()`,
  );
  await page.type(text);
  await Bun.sleep(150);
};
const see = (text: string, tries = 60) =>
  page.wait(
    `document.body.innerText.replace(/\\s+/g,' ').includes(${J(text)})`,
    `«${text}» not seen`,
    tries,
  );
const gone = (text: string) =>
  page.wait(
    `!document.body.innerText.includes(${J(text)})`,
    `«${text}» still there`,
    40,
  );
const flow = async (name: string, run: () => Promise<void>) => {
  if (only && !name.includes(only)) return;
  try {
    await run();
    const errs = (await page.js("window.errs")) as string[];
    if (errs?.length) throw new Error(errs[0]);
    console.log("ok  ", name);
  } catch (e) {
    failed++;
    console.log(
      "NO  ",
      name,
      "·",
      String((e as Error).message)
        .split("@")[0]!
        .slice(0, 160),
    );
    await Bun.write(
      `${import.meta.dir}/shots/fail-${failed}.png`,
      Buffer.from(
        (await page.call("Page.captureScreenshot", { format: "png" })).data,
        "base64",
      ),
    );
  }
};

await flow("first time: account, workspace, first work", async () => {
  await open("/", "first");
  await write("Your name", "Ben");
  await write("Email", "ben@darkcompany.os");
  await write("Password", "a-long-password");
  await write("Confirm password", "a-long-password");
  await click("Create account");
  await write("Name", "Acme");
  await click("Create workspace");
  await see("Acme");
  await see("Choose a folder");
});
await flow("new session: harness, folder, words, answer", async () => {
  await open("/w/hq/");
  await click("With");
  await click("CX Codex").catch(() => click("Codex"));
  await click("Folder");
  await click("site");
  await write("What to do", "Make the first page faster");
  await page.enter();
  await see("Make the first page faster");
  await see("tests pass", 90);
});
await flow("new session: its own model and a branch", async () => {
  await open("/w/hq/");
  await click("How it starts");
  await write("New branch", "faster");
  await see("Permissions");
});
await flow("give work to an agent", async () => {
  await open("/w/hq/");
  await click("With");
  await click("flux");
  await write("What to do", "Bigger names please");
  await page.enter();
  await see("One sidebar");
  await see("Bigger names please");
});
await flow("allow a command from the home", async () => {
  await open("/w/hq/");
  await click("Allow once");
  await gone("cargo test -p zerolux");
});
await flow("deny and say why", async () => {
  await open("/w/hq/console/relink");
  await click("Deny…");
  await write("Reason", "Not now");
  await click("Deny");
  await see("I will not run it", 60);
});
await flow("answer a question", async () => {
  await open("/w/hq/console/copy");
  await click("January 15");
  await see("The date is in the page", 60);
});
await flow("write in a chat, an agent answers", async () => {
  await open("/w/hq/chats/team");
  await write("Message", "@flux thank you").catch(() =>
    write("Write to", "@flux thank you"),
  );
  await page.enter();
  await see("@flux thank you");
  await Bun.sleep(3200);
  await see("I looked at it", 40);
});
await flow("queue words while it works, send them now", async () => {
  await open("/w/hq/console/drag");
  await write("Write to", "And the videos");
  await page.enter();
  await see("And the videos");
});
await flow("interrupt it", async () => {
  await open("/w/hq/console/drag");
  await click("Interrupt");
  await gone("Working…");
});
await flow("two side by side, then one", async () => {
  await open("/w/hq/console/drag");
  await page.js(
    `document.querySelector('a[href$="/chats/team"]').closest('[class*="group/row"]').querySelector('button[aria-label="Open beside"]').click()`,
  );
  await see("Much calmer");
  await see("Two images at once");
  await click("Close");
});
const tabsNow = () =>
  page.js(
    `[...document.querySelectorAll('div[data-tab] [role=tab]')].map(e=>(e.getAttribute('aria-selected')==='true'?'*':'')+e.ariaLabel).join(' | ')`,
  ) as Promise<string>;
const isTabs = (want: string) =>
  page
    .wait(
      `[...document.querySelectorAll('div[data-tab] [role=tab]')].map(e=>(e.getAttribute('aria-selected')==='true'?'*':'')+e.ariaLabel).join(' | ')===${J(want)}`,
      `not «${want}»`,
      30,
    )
    .catch(async (e: unknown) => {
      throw new Error(`${(e as Error).message} but «${await tabsNow()}»`);
    });
const press = async (code: string, shift = false) => {
  await page.js(
    `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown",{code:${J(code)},key:${J(code)},altKey:true,shiftKey:${shift},bubbles:true,cancelable:true}))`,
  );
  await Bun.sleep(300);
};
const link = (href: string, init: object = {}) =>
  page.js(
    `document.querySelector('a[data-row][href$=${J(href)}]').dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,...${J(init)}}))`,
  );
const pane = "[data-session-pane]";
const has = (what: string, why: string, tries = 40) => page.wait(what, why, tries);
await flow("session: what it asks first, by key and by hand", async () => {
  await open("/w/hq/console/landing");
  await see("Asks first");
  await page.js(`document.querySelector('${pane} textarea').focus()`);
  for (const now of ["Accept edits", "Plan", "Auto"]) {
    await page.js(
      `document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",shiftKey:true,bubbles:true,cancelable:true}))`,
    );
    await has(
      `[...document.querySelectorAll('${pane} form button')].some(e=>e.innerText.trim()===${J(now)})`,
      `not ${now}`,
    );
  }
  await click("Auto");
  await click("Bypass permissions");
  await has(
    `[...document.querySelectorAll('${pane} form button')].some(e=>e.innerText.trim()==="Bypass permissions")`,
    "not bypass",
  );
});
await flow("session: model, effort and fast in one place", async () => {
  await open("/w/hq/console/landing");
  await click("Opus 5.5");
  await click("Sonnet 5.6");
  await click("xhigh");
  await page.js(
    `[...document.querySelectorAll('label')].find(e=>e.innerText.startsWith("Fast")).querySelector('[role=switch]').click()`,
  );
  await has(
    `[...document.querySelectorAll('${pane} form button')].some(e=>e.innerText.replace(/\\s+/g," ").trim()==="Sonnet 5.6 xhigh fast")`,
    "not as chosen",
  );
});
await flow("session: take what it suggests next", async () => {
  await open("/w/hq/console/landing");
  await has(`document.querySelector('${pane} textarea')?.placeholder.startsWith("Yes, try")`, "nothing suggested");
  await page.js(
    `(()=>{const t=document.querySelector('${pane} textarea');t.focus();t.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true,cancelable:true}))})()`,
  );
  await Bun.sleep(300);
  await page.enter();
  await see("Yes, try a darker first screen");
});
await flow("session: a command of one's own with !", async () => {
  await open("/w/hq/console/landing");
  await write("Write to", "!git status --short");
  await page.enter();
  await see("git status --short");
  await has(`!document.querySelector('${pane} textarea').value`, "still in the box");
});
await flow("session: commands by what they are, a skill in the box", async () => {
  await open("/w/hq/console/landing");
  await write("Write to", "/");
  await see("Security-review".toLowerCase());
  await see("Skills");
  await write("Write to", "uns");
  await page.enter();
  await has(`document.querySelector('${pane} textarea').value === "/unslop "`, "no skill in the box");
});
await flow("session: all it is in the overview", async () => {
  await open("/w/hq/console/drag");
  await click("Panel");
  await see("Keep the order of several images");
  await see("bun run dev");
  await see("Built-in tools");
  await click("MCP servers");
  await click("Sign in");
  await has(
    `document.querySelector('[aria-label="What it can use"]').innerText.replace(/\\s+/g," ").includes("sentry 14 tools")`,
    "still signed out",
  );
  await click("Command");
  await write("Command", "bun run storybook");
  await page.js(
    `[...document.querySelectorAll('section[aria-label=Running] button')].find(e=>e.innerText.trim()==="Run").click()`,
  );
  await see("bun run storybook");
  await see("Storybook is ready");
});
await flow("session: what it waits for goes on aside", async () => {
  await open("/w/hq/console/drag");
  await click("Let it run aside");
  await see("The tests go on beside", 80);
  await click("Panel");
  await has(
    `document.querySelector('section[aria-label="Running"]').innerText.includes("--watch")`,
    "not running aside",
  );
});
await flow("session: from one way to the other", async () => {
  await open("/w/hq/console/invoices");
  await click("The way before");
  await see("The names of the clients are not in them");
  await click("The way after");
  await see("though there is one every other month");
});
await flow("Codex: plan, sandbox and its skills", async () => {
  await open("/w/hq/console/attach");
  await click("On request, Workspace write");
  await click("Read only");
  await has(
    `[...document.querySelectorAll('${pane} form button')].some(e=>e.innerText.trim()==="On request, Read only")`,
    "not read only",
  );
  await page.js(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))`);
  await click("Panel");
  await click("Skills");
  await page.js(`document.querySelector('[role=switch][aria-label=spreadsheets]').click()`);
  await has(
    `document.querySelector('[role=switch][aria-label=spreadsheets]').getAttribute("aria-checked")==="true"`,
    "still off",
  );
});
await flow("extensions: get one, turn one off", async () => {
  await open("/w/hq/extensions");
  await see("More to have");
  await page.js(
    `[...document.querySelectorAll('section[aria-label="More to have"] li')].find(e=>e.innerText.includes("Linear")).querySelector("button").click()`,
  );
  await has(`!!document.querySelector('[role=dialog]')`, "nothing asked");
  await page.js(
    `[...document.querySelectorAll('[role=dialog] button')].find(e=>e.innerText==="Install").click()`,
  );
  await has(
    `document.querySelector('section[aria-label="In this workspace"]').innerText.includes("Linear")`,
    "not installed",
  );
  await page.js(`document.querySelector('[role=switch][aria-label=Mail]').click()`);
  await has(
    `![...document.querySelectorAll('nav[aria-label=Places] a')].some(e=>e.innerText.includes("Calendar"))`,
    "its pages are still in the bar",
  );
});
await flow("bar: keep a place under More, change its look", async () => {
  await open("/w/hq/");
  const menu = (label: string) =>
    page.js(
      `[...document.querySelectorAll('nav[aria-label=Places] a')].find(e=>e.innerText.includes(${J(label)})).dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:60,clientY:200}))`,
    );
  await menu("Files");
  await click("Keep under More");
  await has(
    `![...document.querySelectorAll('nav[aria-label=Places] a')].some(e=>e.innerText.includes("Files"))`,
    "still there",
  );
  await Bun.sleep(300);
  await click("More");
  await click("Files");
  await isTabs("*Files");
  await menu("Tasks");
  await click(process.env.ICONS ? "Show with names" : "Show as icons");
  await has(
    `!!document.querySelector('[role=group][aria-label=Workspaces]') === ${!process.env.ICONS}`,
    "looks the same",
  );
});
await flow("tabs: go somewhere in one, and back", async () => {
  await open("/w/hq/");
  await isTabs("*Home");
  await link("/console/landing");
  await isTabs("*Landing page, second version");
  await link("/chats/team");
  await isTabs("*Team");
  await click("Back");
  await isTabs("*Landing page, second version");
  await click("Forward");
  await isTabs("*Team");
});
await flow(
  "tabs: a new one, behind with ⌘, closed and open again",
  async () => {
    await open("/w/hq/console/landing");
    await click("New tab");
    await isTabs("Landing page, second version | *Home");
    await link("/chats/team");
    await isTabs("Landing page, second version | *Team");
    await link("/console/drag", { metaKey: true });
    await isTabs(
      "Landing page, second version | *Team | Drop images anywhere in a session",
    );
    await press("Digit3");
    await isTabs(
      "Landing page, second version | Team | *Drop images anywhere in a session",
    );
    await press("KeyW");
    await isTabs("Landing page, second version | *Team");
    await press("KeyT", true);
    await isTabs(
      "Landing page, second version | Team | *Drop images anywhere in a session",
    );
    // One already open comes forward, it does not open twice.
    await link("/console/landing");
    await isTabs(
      "*Landing page, second version | Team | Drop images anywhere in a session",
    );
  },
);
await flow("tabs: what is written waits in its tab", async () => {
  await open("/w/hq/console/landing");
  await write("Write to", "A darker first screen, yes");
  await click("New tab");
  await press("Digit1");
  await page.wait(
    `[...document.querySelectorAll("textarea")].some(e=>e.offsetParent && e.value==="A darker first screen, yes")`,
    "the words are gone",
    30,
  );
});
await flow("tabs: a meeting goes on behind the others", async () => {
  await open("/w/hq/console/landing");
  await link("/meetings?room=mt1").catch(() =>
    page.js(
      `[...document.querySelectorAll('a[data-row]')].find(e=>e.href.includes('room=mt1')).click()`,
    ),
  );
  await isTabs("Landing page, second version | *Launch check");
  await see("So the page is ready", 60);
  await press("Digit1");
  await Bun.sleep(4000);
  await press("Digit2");
  await see("The build is ready too", 30);
  if ((await page.js("window.met")) !== 1)
    throw new Error("left and joined again");
});
const mouse = async (type: string, x: number, y: number, held = true) => {
  await page.call("Input.dispatchMouseEvent", {
    type,
    x,
    y,
    button: held ? "left" : "none",
    buttons: held && type !== "mouseReleased" ? 1 : 0,
    clickCount: 1,
  });
  await Bun.sleep(40);
};
await flow("tabs: one dropped on the page goes beside", async () => {
  await open("/w/hq/console/landing");
  await link("/chats/team", { metaKey: true });
  await isTabs("*Landing page, second version | Team");
  await Bun.sleep(400);
  const at = (await page.js(
    `(()=>{const r=[...document.querySelectorAll('div[data-tab] [role=tab]')][1].getBoundingClientRect();return {x:r.x+40,y:r.y+16}})()`,
  )) as any;
  await mouse("mouseMoved", at.x, at.y, false);
  await mouse("mousePressed", at.x, at.y);
  for (let i = 1; i <= 10; i++)
    await mouse("mouseMoved", at.x + i * 30, at.y + i * 40);
  await mouse("mouseReleased", at.x + 300, at.y + 400);
  await page.wait(
    `document.querySelectorAll('[role=tablist][aria-label$=" tabs"]').length === 2`,
    "still one side",
    30,
  );
  await see("Much calmer");
  await see("Shall I try a darker");
});
await flow("tabs: resting on one says what it does now", async () => {
  await open("/w/hq/console/landing");
  await link("/console/relink", { metaKey: true });
  const at = (await page.js(
    `(()=>{const r=[...document.querySelectorAll('div[data-tab] [role=tab]')][1].getBoundingClientRect();return {x:r.x+40,y:r.y+16}})()`,
  )) as any;
  await mouse("mouseMoved", at.x, at.y + 300, false);
  await mouse("mouseMoved", at.x, at.y, false);
  await page.wait(
    `!!document.querySelector('[data-slot=preview-card-content]')?.innerText.includes("cargo test")`,
    "nothing said",
    40,
  );
});
await flow("tabs: a pinned one stays on its page", async () => {
  await open("/w/hq/console/landing");
  await page.js(
    `document.querySelector('div[data-tab] [role=tab]').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:400,clientY:20}))`,
  );
  await click("Pin");
  await Bun.sleep(300);
  await link("/chats/team");
  await isTabs("Landing page, second version | *Team");
});
await flow("one box: open what is there, or write to someone", async () => {
  await open("/w/hq/");
  await write("What to do", "invo");
  await click("Invoices of December");
  await isTabs("*Invoices of December");
  await open("/w/hq/");
  await click("With");
  await page.wait(`!!document.querySelector('[role=menuitem]')`, "no menu", 30);
  await page.js(
    `[...document.querySelectorAll('[role=menuitem]')].find(e=>e.innerText.includes('Marta')).click()`,
  );
  await Bun.sleep(300);
  await write("What to do", "I am looking at it now");
  await page.enter();
  await isTabs("*Marta");
  await see("I am looking at it now");
});
await flow("find what was said", async () => {
  await open("/w/hq/");
  await click("Search");
  await page.type("invoices");
  await see("Invoices of December");
  await see("In what was said", 30);
});
await flow("rename, pin, archive", async () => {
  await open("/w/hq/console/landing");
  await click("Session actions");
  await click("Pin");
  await Bun.sleep(400);
  await click("Session actions");
  await click("Archive");
});
await flow("start a chat", async () => {
  await open("/w/hq/");
  await click("With");
  await click("New group");
  await see("Start chat");
});
await flow("a session from the terminal", async () => {
  await open("/w/hq/");
  await click("CC Tidy the shell scripts").catch(() =>
    page.js(`document.querySelector('a[href*="native/nat1"]').click()`),
  );
  await see("one folder now");
});
await flow("a person's page and an agent's", async () => {
  await open("/w/hq/org");
  await page.js(
    `[...document.querySelectorAll('main button')].find(e=>e.innerText.includes('nabu')).click()`,
  );
  await see("nabu");
});
await flow("switch workspace", async () => {
  await open("/w/hq/");
  await click("Z ZeroLux HQ").catch(() =>
    page.js(
      `[...document.querySelectorAll('aside button')].find(e=>e.innerText.includes('ZeroLux HQ')).click()`,
    ),
  );
  await see("Shopify apps");
  await see("Book village");
});
await flow("settings and back", async () => {
  await open("/w/hq/console/drag");
  await page.js(`document.querySelector('button[aria-label="Ben"]').click()`);
  await click("Settings");
  await see("Devices");
  await click("Back");
  await see("Two images at once");
});
await flow("narrow: the list, a session, back", async () => {
  await open("/w/hq/console", "full", [390, 844]);
  await see("For you");
  await page.js(`document.querySelector('a[href$="/console/relink"]').click()`);
  await see("41 of them");
  await click("All sessions");
  await see("For you");
});
const row = (title: string) =>
  `[...document.querySelectorAll('[data-line]')].find(e=>e.querySelector('a').innerText.includes(${J(title)}))`;
await flow(
  "clear all that waits from the board, without leaving it",
  async () => {
    await open("/w/hq/");
    await see("For you");
    await click("Allow once");
    await click("January 15");
    for (const title of [
      "Release checks",
      "Team",
      "Invoices",
      "Marta",
      "One sidebar",
    ]) {
      await page.js(
        `${row(title)}.querySelector('button[aria-label="Done"]').click()`,
      );
      await Bun.sleep(250);
    }
    // Both go on with what was answered, and come back with what they did.
    await see("The date is in the page now", 60);
    await see("putting them in one", 60);
    await Bun.sleep(1500);
    for (const title of ["Why relinking", "Launch page copy"])
      await page.js(
        `${row(title)}.querySelector('button[aria-label="Done"]').click()`,
      );
    await page.wait(
      `!document.querySelector('nav [aria-label$="waiting for you"]')`,
      "something still waits",
      40,
    );
  },
);
await flow("read a result where it is, and answer it", async () => {
  await open("/w/hq/");
  await click("Invoices of December:");
  await see("though there is one every other month");
  await page.type("Remove the doubles");
  await page.enter();
  await page.wait(
    `!!document.querySelector('nav [aria-label="6 waiting for you"]')`,
    "still waits",
    40,
  );
});
await flow("the arrows walk the board, a number answers", async () => {
  await open("/w/hq/");
  const key = (key: string) =>
    page.js(
      `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown",{key:${J(key)},bubbles:true,cancelable:true}))`,
    );
  await key("ArrowUp");
  await key("ArrowDown");
  await page.wait(
    `!!document.activeElement?.innerText.includes("Launch page copy")`,
    "not on the second row",
    20,
  );
  await key("1");
  await page.wait(
    `!${row("Launch page copy")}?.querySelector('[data-do]')`,
    "still asks",
    40,
  );
});
await flow("open from the board, and back to it", async () => {
  await open("/w/hq/");
  await page.js(`${row("Invoices")}.querySelector("a").click()`);
  await page.wait(
    `!!document.querySelector('textarea[placeholder^="Write to"]')`,
    "not open",
    30,
  );
  await click("Home");
  await page.wait(
    `!!document.querySelector('[data-line] svg line')`,
    "no lines",
    20,
  );
});
await flow("a session's line goes to what one asked", async () => {
  await open("/w/hq/console/drag");
  await page.js(
    `document.querySelector('nav[aria-label="Turns"] button').click()`,
  );
  await page.wait(
    `document.querySelector('nav[aria-label="Turns"] button').getAttribute("aria-current") === "step"`,
    "not there",
    40,
  );
});
await flow("begin work over any page", async () => {
  await open("/w/hq/chats/team");
  await page.js(
    `dispatchEvent(new KeyboardEvent("keydown",{key:"i",metaKey:true,bubbles:true}))`,
  );
  await page.wait(
    `document.activeElement?.ariaLabel === "What to do"`,
    "the box is not in front",
    30,
  );
  await page.type("Write the changelog");
  await page.enter();
  await see("Write the changelog");
  await see("tests pass", 90);
});
await flow("allow a command from its row's preview", async () => {
  await open("/w/hq/console/landing");
  const at = (await page.js(
    `(()=>{const r=document.querySelector('nav[aria-label="Conversations"] a[href$="/console/relink"]').getBoundingClientRect();return {x:r.x+60,y:r.y+12}})()`,
  )) as any;
  await page.call("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: at.x,
    y: at.y + 200,
  });
  await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await see("cargo test -p zerolux", 25);
  await click("Allow once");
  await page.wait(
    `!document.querySelector('nav[aria-label="Conversations"] a[href$="/console/relink"] [aria-label="Asks"]')`,
    "still asks",
    40,
  );
});
console.log(failed ? `${failed} non riusciti` : "tutti riusciti");
process.exit(failed ? 1 : 0);
