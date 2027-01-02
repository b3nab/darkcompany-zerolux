// The basic flows, done as a person does them: clicks and keys on the app itself, each to its end.
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const page = await browser(
    `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
  ),
  base = `http://127.0.0.1:${process.env.PORT ?? 5192}`;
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
      source: `window.name="design:${scenario}${size[0]! < 700 ? "" : ":mac"}"; try{ if (!sessionStorage.kept) { localStorage.clear(); sessionStorage.kept = 1; } }catch{}; window.errs=[]; addEventListener("error",e=>errs.push(e.message));`,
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

/** One of the lists, chosen from the bar. */
const list = async (name: string) => {
  await page.js(
    `(() => { const b = [...document.querySelectorAll("nav[aria-label=Places] button")].find((e) => e.innerText.trim().startsWith("${name}")); if (b?.ariaPressed === "false") b.click(); })()`,
  );
  await Bun.sleep(250);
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
  await list("Chats");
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
const board = `[...document.querySelectorAll('[data-widget]')].map(e=>e.getAttribute('aria-label')).join(' | ')`;
const isBoard = (want: string) =>
  has(`${board}===${J(want)}`, `not «${want}»`).catch(async (e: unknown) => {
    throw new Error(`${(e as Error).message} but «${await page.js(board)}»`);
  });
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
/** A row, in the list that holds it. */
const link = async (href: string, init: object = {}) => {
  await list(
    href.startsWith("/chats")
      ? "Chats"
      : href.startsWith("/meetings")
        ? "Meetings"
        : "Sessions",
  );
  return page.js(
    `document.querySelector('a[data-row][href$=${J(href)}]').dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,...${J(init)}}))`,
  );
};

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
const pane = "[data-session-pane]";
const has = (what: string, why: string, tries = 40) =>
  page.wait(what, why, tries);
/** Its settings are there once one writes in it. */
const openBox = () =>
  page.js(`document.querySelector('${pane} textarea[data-composer]').focus()`);
await flow("session: what it asks first, by key and by hand", async () => {
  await open("/w/hq/console/landing");
  await openBox();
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
  await openBox();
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
  await has(
    `document.querySelector('${pane} textarea')?.placeholder.startsWith("Yes, try")`,
    "nothing suggested",
  );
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
  await has(
    `!document.querySelector('${pane} textarea').value`,
    "still in the box",
  );
});
await flow(
  "session: commands by what they are, a skill in the box",
  async () => {
    await open("/w/hq/console/landing");
    await write("Write to", "/");
    await see("Security-review".toLowerCase());
    await see("Skills");
    await write("Write to", "uns");
    await page.enter();
    await has(
      `document.querySelector('${pane} textarea').value === "/unslop "`,
      "no skill in the box",
    );
  },
);
await flow("session: all it is in the overview", async () => {
  await open("/w/hq/console/drag");
  await click("Overview");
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
  await click("Overview");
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
  await openBox();
  await click("On request, Workspace write");
  await click("Read only");
  await has(
    `[...document.querySelectorAll('${pane} form button')].some(e=>e.innerText.trim()==="On request, Read only")`,
    "not read only",
  );
  await page.js(
    `document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))`,
  );
  await click("Overview");
  await click("Skills");
  await page.js(
    `document.querySelector('[role=switch][aria-label=spreadsheets]').click()`,
  );
  await has(
    `document.querySelector('[role=switch][aria-label=spreadsheets]').getAttribute("aria-checked")==="true"`,
    "still off",
  );
});
const inside = (label: string) =>
  `document.querySelector('section[aria-label=${J(label)}]')?.innerText ?? ""`;
await flow("extensions: get one from a marketplace, turn one off", async () => {
  await open("/w/hq/extensions");
  await click("Open Shelf");
  await page.js(
    `[...document.querySelectorAll('li')].find(e=>e.innerText.includes("Sentry")).querySelector("button").click()`,
  );
  await has(`!!document.querySelector('[role=dialog]')`, "nothing asked");
  await page.js(
    `[...document.querySelectorAll('[role=dialog] button')].find(e=>e.innerText==="Install").click()`,
  );
  await Bun.sleep(600);
  await click("In this workspace");
  await has(
    `(${inside("In this workspace")}).includes("Sentry")`,
    "not installed",
  );
  await page.js(
    `document.querySelector('[role=switch][aria-label=Mail]').click()`,
  );
  await has(
    `![...document.querySelectorAll('nav[aria-label=Places] a')].some(e=>e.innerText.includes("Calendar"))`,
    "its pages are still in the bar",
  );
  await click("Home");
  await isBoard("For you | Working now | Team | Today | Tasks | Start with");
});
await flow("extensions: a marketplace of one's own", async () => {
  await open("/w/hq/extensions");
  await click("Add a marketplace");
  await has(
    `!!document.querySelector('[role=dialog] input')`,
    "no address asked",
  );
  await write("Marketplace address", "https://tools.example.com/index.json");
  await page.js(
    `[...document.querySelectorAll('[role=dialog] button')].find(e=>e.innerText==="Add").click()`,
  );
  await see("The first extension of this marketplace");
  await click("More").catch(() => {});
});
await flow("extensions: write one, share it", async () => {
  await open("/w/hq/extensions/new");
  await page.js(
    `[...document.querySelectorAll('[role=radio]')].find(e=>e.innerText.includes("Write it yourself")).click()`,
  );
  await write("Name", "Customers of ours");
  await see("ben.customers-of-ours");
  await click("Create it");
  await see("~/extensions/customers-of-ours");
  await page.js(
    `[...document.querySelectorAll('li')].find(e=>e.innerText.includes("Customers of ours")).querySelectorAll("button")[1].click()`,
  );
  await has(`!!document.querySelector('[role=dialog]')`, "nothing asked");
  await Bun.sleep(700);
  await page.js(
    `[...document.querySelectorAll('[role=dialog] [role=radio]')].find(e=>e.innerText.includes("Dark Company")).click()`,
  );
  await page.js(
    `[...document.querySelectorAll('[role=dialog] button')].find(e=>e.innerText==="Share").click()`,
  );
  await see("In Dark Company");
});
await flow("extensions: tell an agent to make one", async () => {
  await open("/w/hq/extensions/new");
  await write("What it should do", "A page with our customers");
  await click("Make it");
  await see("Make a ZeroLux extension: A page with our customers");
});
await flow("bar: keep a place under More", async () => {
  await open("/w/hq/");
  await page.js(
    `[...document.querySelectorAll('nav[aria-label=Places] a')].find(e=>e.innerText.includes("Files")).dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:60,clientY:200}))`,
  );
  await click("Keep under More");
  await has(
    `![...document.querySelectorAll('nav[aria-label=Places] a')].some(e=>e.innerText.includes("Files"))`,
    "still there",
  );
  await Bun.sleep(300);
  await click("More");
  await click("Files");
  await isTabs("Home, pinned | *Files");
});
await flow("tabs: go somewhere in one, and back", async () => {
  await open("/w/hq/console/landing");
  await isTabs("Home, pinned | *Landing page, second version");
  await link("/chats/team");
  await isTabs("Home, pinned | *Team");
  await click("Back");
  await isTabs("Home, pinned | *Landing page, second version");
  await click("Forward");
  await isTabs("Home, pinned | *Team");
});
await flow(
  "tabs: a new one, behind with ⌘, closed and open again",
  async () => {
    await open("/w/hq/console/landing");
    await click("New tab");
    await isTabs("Home, pinned | Landing page, second version | *New session");
    await link("/chats/team");
    await has(
      `[...document.querySelectorAll("[role=tab]")].map((e)=>(e.ariaLabel||e.innerText)).join().includes("Landing page, second version")&&location.pathname.endsWith("/chats/team")`,
      "the pinned one left its page",
    );
    await link("/console/drag", { metaKey: true });
    await isTabs(
      "Home, pinned | Landing page, second version | *Team | Drop images anywhere in a session",
    );
    await press("Digit4");
    await isTabs(
      "Home, pinned | Landing page, second version | Team | *Drop images anywhere in a session",
    );
    await press("KeyW");
    await has(
      `[...document.querySelectorAll("[role=tab]")].map((e)=>(e.ariaLabel||e.innerText)).join().includes("Landing page, second version")&&location.pathname.endsWith("/chats/team")`,
      "the pinned one left its page",
    );
    await press("KeyT", true);
    await isTabs(
      "Home, pinned | Landing page, second version | Team | *Drop images anywhere in a session",
    );
    // One already open comes forward, it does not open twice.
    await link("/console/landing");
    await isTabs(
      "Home, pinned | *Landing page, second version | Team | Drop images anywhere in a session",
    );
  },
);
await flow("tabs: what is written waits in its tab", async () => {
  await open("/w/hq/console/landing");
  await write("Write to", "A darker first screen, yes");
  await click("New tab");
  await press("Digit2");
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
  await isTabs("Home, pinned | Landing page, second version | *Launch check");
  await see("So the page is ready", 60);
  await press("Digit2");
  await Bun.sleep(4000);
  await press("Digit3");
  await see("The build is ready too", 30);
  if ((await page.js("window.met")) !== 1)
    throw new Error("left and joined again");
});
await flow(
  "meeting: everyone in a tile, every control does its work",
  async () => {
    await open("/w/hq/meetings?room=mt1&people=3&coming=1");
    const count = (what: string, n: number) =>
      page.wait(
        `document.querySelectorAll('${what}').length === ${n}`,
        `not ${n} of ${what}`,
        80,
      );
    const press = (name: string) =>
      page.js(
        `(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.offsetParent&&e.ariaLabel===${JSON.stringify(name)});if(!b)throw new Error("no ${name}");b.click()})()`,
      );
    const room = 'ul[aria-label="In the room"] > li';
    await count(room, 4);
    await count("li[data-invited]", 1);
    await count("li[data-speaking]", 1);
    // A camera and a screen of its own, without a real one.
    await page.js(
      `navigator.mediaDevices.getUserMedia = navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement("canvas"); c.getContext("2d").fillRect(0, 0, 10, 10); return c.captureStream(1); }`,
    );
    await press("Turn the camera on");
    await count(`${room.replaceAll("'", "")} video`, 1);
    await press("Turn the camera off");
    await count(`${room} video`, 0);
    await press("Share the screen");
    await count("[data-screen]", 1);
    await press("Stop sharing");
    await count("[data-screen]", 0);
    await press("Mute");
    await count('[aria-label="Muted"]', 1);
    await press("Unmute");
    await count('[aria-label="Muted"]', 0);
    await press("Chat");
    await count('aside[aria-label="Chat"]', 0);
    await press("Chat");
    await count('aside[aria-label="Chat"]', 1);
    await click("Invite");
    await count('[data-invite="luca"]', 1);
    await page.js(`document.querySelector('[data-invite="luca"]').click()`);
    await count(room, 5);
    await count("li[data-invited]", 2);
    await click("Invite");
    await count('[data-invite="nabu"]', 1);
    await page.js(`document.querySelector('[data-invite="nabu"]').click()`);
    await count(room, 6);
    // Both come in a little later.
    await count("li[data-invited]", 1);
    await press("Raise your hand");
    await count('[aria-label="Hand raised"]', 1);
    await press("Lower your hand");
    await count('[aria-label="Hand raised"]', 0);
    await press("Leave");
    await see("Live now", 40);
  },
);
await flow(
  "meeting: alone, who to bring in is beside; ended for everyone",
  async () => {
    await open("/w/hq/meetings?room=mt1&people=1");
    await page.wait(
      `document.querySelectorAll('ul[aria-label="In the room"] [data-invite]').length > 3`,
      "nobody to invite",
      80,
    );
    await page.js(`document.querySelector('li [data-invite="marta"]').click()`);
    await page.wait(
      `document.querySelectorAll('li[data-invited]').length === 1 && !document.querySelector('li [data-invite]')`,
      "not invited",
    );
    await page.js(
      `document.querySelector('button[aria-label="End the meeting"]').click()`,
    );
    await click("End for everyone");
    await page.wait(`!location.search.includes("room=")`, "still in it", 60);
  },
);
await flow(
  "new session: a page of its own, with whom and where in sight",
  async () => {
    await open("/w/hq/chats/team");
    const shown = (what: string) =>
      `[...document.querySelectorAll(${JSON.stringify(what)})].filter((e) => e.offsetParent)`;
    const box = "textarea[aria-label='What to do']";
    const choose = (name: string) =>
      page.js(
        `${shown("button[aria-pressed]")}.find((e) => e.innerText.trim().startsWith("${name}")).click()`,
      );
    await click("New session");
    await page.wait(
      `location.pathname === "/w/hq/new" && document.activeElement?.ariaLabel === "What to do"`,
      "the box is not in front",
      40,
    );
    await page.type("Write the changelog");
    await choose("Codex");
    await choose("site");
    await page.wait(
      `${shown('[role=tabpanel] button[aria-pressed="true"]')}.map((e) => e.innerText.trim().split(/\\s/)[0]).join() === "Codex,site"`,
      "not chosen",
    );
    // Asked again from elsewhere, it is the same page with the words in it.
    await link("/chats/team");
    await list("Sessions");
    await click("New session");
    await page.wait(
      `${shown(box)}.map((e) => e.value).join() === "Write the changelog" && document.activeElement?.ariaLabel === "What to do"`,
      "the words are gone",
      40,
    );
    await page.enter();
    await page.wait(
      `location.pathname.startsWith("/w/hq/console/")`,
      "no session",
      60,
    );
    await see("Write the changelog", 60);
  },
);
await flow("tabs: one dropped on the page goes beside", async () => {
  await open("/w/hq/console/landing");
  await link("/chats/team", { metaKey: true });
  await isTabs("Home, pinned | *Landing page, second version | Team");
  await Bun.sleep(400);
  const at = (await page.js(
    `(()=>{const r=[...document.querySelectorAll('div[data-tab] [role=tab]')][2].getBoundingClientRect();return {x:r.x+40,y:r.y+16}})()`,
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
    `(()=>{const r=[...document.querySelectorAll('div[data-tab] [role=tab]')][2].getBoundingClientRect();return {x:r.x+40,y:r.y+16}})()`,
  )) as any;
  await mouse("mouseMoved", at.x, at.y + 300, false);
  await mouse("mouseMoved", at.x, at.y, false);
  await page.wait(
    `!!document.querySelector('[data-slot=preview-card-content]')?.innerText.includes("cargo test")`,
    "nothing said",
    40,
  );
});
await flow("tabs: the home is first and stays", async () => {
  await open("/w/hq/");
  await isTabs("*Home, pinned");
  await press("KeyW");
  await isTabs("*Home, pinned");
  await link("/chats/team");
  await isTabs("Home, pinned | *Team");
  await press("KeyW");
  await isTabs("*Home, pinned");
  // What was open comes back with the window, the home before it.
  await link("/console/landing");
  await page.call("Page.reload");
  await isTabs("Home, pinned | *Landing page, second version");
  await click("Home");
  await isTabs("*Home, pinned | Landing page, second version");
});
await flow("tabs: a pinned one stays on its page", async () => {
  await open("/w/hq/console/landing");
  await page.js(
    `document.querySelectorAll('div[data-tab] [role=tab]')[1].dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:400,clientY:20}))`,
  );
  await click("Pin");
  await Bun.sleep(300);
  await link("/chats/team");
  await has(
    `[...document.querySelectorAll("[role=tab]")].map((e)=>(e.ariaLabel||e.innerText)).join().includes("Landing page, second version")&&location.pathname.endsWith("/chats/team")`,
    "the pinned one left its page",
  );
});
await flow("one box: open what is there, or write to someone", async () => {
  await open("/w/hq/");
  await write("What to do", "invo");
  await click("Invoices of December");
  await isTabs("Home, pinned | *Invoices of December");
  await open("/w/hq/");
  await click("With");
  await page.wait(`!!document.querySelector('[role=menuitem]')`, "no menu", 30);
  await page.js(
    `[...document.querySelectorAll('[role=menuitem]')].find(e=>e.innerText.includes('Marta')).click()`,
  );
  await Bun.sleep(300);
  await write("What to do", "I am looking at it now");
  await page.enter();
  await isTabs("Home, pinned | *Marta");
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
  await click(
    (await page.js(
      `document.querySelector("[data-view-head] button").getAttribute("aria-label")`,
    )) as string,
  );
  await click("Pin");
  await Bun.sleep(400);
  await click(
    (await page.js(
      `document.querySelector("[data-view-head] button").getAttribute("aria-label")`,
    )) as string,
  );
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
const waits = (title: string) =>
  `[...document.querySelectorAll('[data-wait]')].find(e=>e.dataset.wait===${J(title)})`;
await flow("home: clear all that waits from it", async () => {
  await open("/w/hq/");
  await has(`!!${waits("Why relinking takes 3 seconds")}`, "nothing waits");
  await click("Allow once");
  await click("January 15");
  for (const title of [
    "Release checks",
    "Team",
    "Invoices of December",
    "Marta",
    "One sidebar",
  ]) {
    await page.js(
      `${waits(title)}.querySelector('button[aria-label="Done"]').click()`,
    );
    await Bun.sleep(250);
  }
  await see("The date is in the page now", 60);
  await see("putting them in one", 60);
  await Bun.sleep(1500);
  for (const title of ["Why relinking takes 3 seconds", "Launch page copy"])
    await page.js(
      `${waits(title)}.querySelector('button[aria-label="Done"]').click()`,
    );
  await has(
    `!document.querySelector('nav [aria-label$="waiting for you"]')`,
    "something still waits",
  );
});
const FIRST =
  "For you | Working now | Calendar | Team | Today | Tasks | Inbox | Start with";
await flow("home: add, take away, and find it so again", async () => {
  await open("/w/hq/");
  await isBoard(FIRST);
  await click("Customize");
  await click("Add Note");
  await isBoard(`${FIRST} | Note`);
  await Bun.sleep(900);
  await click("Take Inbox away");
  await isBoard(
    "For you | Working now | Calendar | Team | Today | Tasks | Start with | Note",
  );
  await click("Done");
  await page.js(
    `document.querySelector('textarea[aria-label=Note]').scrollIntoView({block:'center'})`,
  );
  await write("Note", "Call the printer");
  await page.call("Page.reload");
  await Bun.sleep(2500);
  await isBoard(
    "For you | Working now | Calendar | Team | Today | Tasks | Start with | Note",
  );
  await has(
    `document.querySelector('textarea[aria-label=Note]').value==="Call the printer"`,
    "the note is gone",
  );
});
await flow("home: move and resize by keys", async () => {
  await open("/w/hq/");
  await click("Customize");
  await page.js(`document.querySelector('[data-widget=calendar]').focus()`);
  const key = (key: string) =>
    page.js(
      `document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:${J(key)},bubbles:true,cancelable:true}))`,
    );
  await key("ArrowRight");
  await isBoard(
    "For you | Working now | Team | Calendar | Today | Tasks | Inbox | Start with",
  );
  await key("+");
  await has(
    `document.querySelector('[data-widget=calendar] [role=radio][aria-checked=true]').ariaLabel !== "Small"`,
    "as small as before",
  );
});
await flow("home: drag one over another", async () => {
  await open("/w/hq/");
  await click("Customize");
  await Bun.sleep(700);
  const [a, b] = (await page.js(
    `['tasks','today'].map(id=>{const r=document.querySelector('[data-widget='+id+']').getBoundingClientRect();return {x:r.x+90,y:r.y+18,cx:r.x+r.width/2,cy:r.y+r.height/2}})`,
  )) as any;
  await mouse("mouseMoved", a.x, a.y, false);
  await mouse("mousePressed", a.x, a.y);
  for (let i = 1; i <= 12; i++)
    await mouse(
      "mouseMoved",
      a.x + ((b.cx - a.x) * i) / 12,
      a.y + ((b.cy - a.y) * i) / 12,
    );
  await mouse("mouseReleased", b.cx, b.cy);
  await isBoard(
    "For you | Working now | Calendar | Team | Tasks | Today | Inbox | Start with",
  );
});
await flow("home: follow a session, write to it from there", async () => {
  await open("/w/hq/");
  await page.js(
    `document.querySelector('a[data-row][href$="/console/landing"]').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:200,clientY:300}))`,
  );
  await click("Put on the home");
  await isBoard(`${FIRST} | Landing page, second version`);
  await page.js(
    `document.querySelector('input[aria-label="Write to Landing page, second version"]')?.scrollIntoView({block:"center"})`,
  );
  await write("Write to Landing page, second version", "Yes, darker");
  await page.enter();
  await has(
    `[...document.querySelectorAll('[data-widget]')].at(-1).innerText.includes("tests pass")||[...document.querySelectorAll('[data-widget]')].at(-1).innerText.includes("holds")||[...document.querySelectorAll('[data-widget]')].at(-1).innerText.includes("simpler one")`,
    "no answer there",
    120,
  );
});
await flow("home: words ready to send", async () => {
  await open("/w/hq/");
  await page.js(
    `[...document.querySelectorAll('[data-widget=starts] button')].find(e=>e.innerText.startsWith("Run the tests")).click()`,
  );
  await has(
    `document.querySelector('textarea[aria-label="What to do"]').value.startsWith("Run the tests")`,
    "not in the box",
  );
});
await flow("activity: back in time, closer, and to now", async () => {
  await open("/w/hq/org");
  await page.js(
    `[...document.querySelectorAll('[role=radio]')].find(e=>e.innerText.trim()==="Activity").click()`,
  );
  const at = `document.querySelector('[role=region][aria-label=Activity]')`;
  await has(`!!${at}`, "not drawn");
  await has(`${at}.scrollLeft > 1000`, "not at now");
  const wide = (await page.js(`${at}.scrollWidth`)) as number;
  await page.js(`${at}.scrollLeft = 20`);
  await has(`${at}.scrollWidth > ${wide} * 1.5`, "no week before");
  await has(`${at}.scrollLeft > 1000`, "it jumped to the beginning");
  await page.js(
    `[...document.querySelectorAll('[role=radio]')].find(e=>e.innerText.trim()==="Hours").click()`,
  );
  await Bun.sleep(400);
  await click("Now");
  await has(
    `${at}.scrollLeft + ${at}.clientWidth > ${at}.scrollWidth - 60`,
    "not back at now",
    60,
  );
});
const plan = (name: string) =>
  page.js(
    `(()=>{const e=[...document.querySelectorAll('footer a[href*=usage]')].find(e=>e.ariaLabel.startsWith(${J(name)}));const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
  ) as Promise<{ x: number; y: number }>;
const glance = `(document.querySelector('[data-slot=preview-card-content]')?.innerText??"")`;
await flow(
  "plans: the bar's detail as one points at it, the page as one presses",
  async () => {
    await open("/w/hq/");
    const claude = await plan("Claude Max");
    await mouse("mouseMoved", claude.x, claude.y, false);
    await has(
      `${glance}.includes("Current session")&&${glance}.includes("All models")&&${glance}.includes("Fable")`,
      "no detail of Claude",
    );
    const gpt = await plan("ChatGPT Pro 100");
    await mouse("mouseMoved", gpt.x, gpt.y, false);
    await has(
      `${glance}.includes("Weekly limit")&&!${glance}.includes("5-hour")&&${glance}.includes("2 resets to use")`,
      "no detail of ChatGPT",
    );
    await mouse("mousePressed", gpt.x, gpt.y);
    await mouse("mouseReleased", gpt.x, gpt.y);
    await isTabs("Home, pinned | *Plans and usage");
    await mouse("mouseMoved", 700, 200, false);
    await has(`${glance}===""`, "the detail stays");
  },
);
await flow("plans: use a reset, or think again", async () => {
  await open("/w/hq/usage");
  await see("2 available");
  await click("Use");
  await see("It cannot be undone");
  await click("Cancel");
  await see("2 available");
  await click("Use");
  await click("Use this reset");
  await see("Your limits are full again");
  await see("1 available");
  await has(
    `document.querySelector('article[aria-label="ChatGPT Pro 100"] [role=meter][aria-label="Weekly limit"]').ariaValueNow==="0"`,
    "the week is not full again",
  );
  await has(
    `[...document.querySelectorAll('footer a[href*=usage]')].some(e=>e.ariaLabel==="ChatGPT Pro 100, 0% used")`,
    "the bar does not know",
  );
  await click("Use");
  await click("Use this reset");
  await see("it stays yours");
  await see("1 available");
});
await flow(
  "activity: a stroke opens its session, today and days before",
  async () => {
    for (const back of [0, 3]) {
      await open("/w/hq/org?view=activity");
      for (let i = 0; i < back; i++) {
        await click("A day back");
        await Bun.sleep(700);
      }
      const at = (await page.js(
        `(()=>{const v=document.querySelector('[role=region][aria-label=Activity]').getBoundingClientRect();const e=[...document.querySelectorAll('button[aria-label]')].filter(e=>/, [0-9]+:[0-9]+$/.test(e.ariaLabel)).find(e=>{const r=e.getBoundingClientRect();return r.left>v.left+260&&r.right<v.right-10&&r.width<400});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      )) as any;
      await mouse("mouseMoved", at.x, at.y, false);
      await mouse("mousePressed", at.x, at.y);
      await mouse("mouseReleased", at.x, at.y);
      await has(
        `location.pathname.includes("/console/")`,
        `not opened, ${back} days back`,
      );
    }
  },
);
await flow("mail: read, unread, archived", async () => {
  await open("/w/hq/x/zerolux.mail/mail");
  const unread = `[...document.querySelectorAll('button[aria-label="Mark as read"]')].length`;
  await has(`${unread} > 0`, "nothing unread");
  const before = (await page.js(unread)) as number;
  await page.js(
    `document.querySelector('button[aria-label="Mark as read"]').click()`,
  );
  await has(`${unread} === ${before - 1}`, "still unread");
});
await flow("every page: nothing lies over what one presses", async () => {
  for (const path of [
    "/",
    "/org",
    "/org?view=activity",
    "/extensions",
    "/extensions/yours",
    "/console/drag",
    "/chats/team",
    "/x/zerolux.projects/projects",
    "/settings",
  ]) {
    await open(`/w/hq${path}`);
    const over = await page.js(
      `[...document.querySelectorAll('div[data-tab] [role=tab], button[aria-label="Back"], button[aria-label="Hide the sidebar"], nav[aria-label=Places] a, header button, footer a, footer button')].filter(e=>{const r=e.getBoundingClientRect();if(r.width<2||e.closest('[inert]')||e.disabled)return false;const t=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !(t&&(e.contains(t)||t.contains(e)&&t.closest('button,a')))}).map(e=>e.ariaLabel||e.innerText).join(", ")`,
    );
    if (over) throw new Error(`${path}: ${over}`);
  }
});
await flow("plans: each apart, along the whole window", async () => {
  await open("/w/hq/");
  await has(
    `(()=>{const f=document.querySelector('footer:has([role=status])');const r=f.getBoundingClientRect();return r.width===innerWidth&&r.bottom===innerHeight&&f.children.length===3&&f.lastElementChild.role==='status'&&/^\\d+\\.\\d+/.test(f.lastElementChild.innerText)&&f.innerText.includes("Claude Max")&&f.innerText.includes("ChatGPT Pro")})()`,
    "not so",
  );
});
await flow("bar: More only without room, Extensions last", async () => {
  const names = `[...document.querySelectorAll('nav[aria-label=Places] > *')].map(e=>e.innerText.replace(/[0-9\\n]/g,"").trim()).join(" ")`;
  await open("/w/hq/");
  await has(
    `${names}==="Home Sessions Chats Meetings  People Tasks Files Mail Calendar Extensions"`,
    "not all",
  );
  await open("/w/hq/", "full", [1280, 560]);
  await has(`/ More Extensions$/.test(${names})`, "no More before Extensions");
  await click("More");
  await page.js(
    `[...document.querySelectorAll('[role=menuitem]')].find(e=>e.innerText.trim()==="Calendar").click()`,
  );
  await isTabs("Home, pinned | *Calendar");
});
await flow("a session's line goes to what one asked", async () => {
  await open("/w/hq/console/drag");
  // Low enough for its work not to fit.
  const high = (height: number) =>
    page.call("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  await high(480);
  await Bun.sleep(300);
  await page.js(
    `document.querySelector('nav[aria-label="Turns"] button').click()`,
  );
  await page.wait(
    `document.querySelector('nav[aria-label="Turns"] button').getAttribute("aria-current") === "step"`,
    "not there",
    40,
  );
  await high(900);
});
await flow("begin work over any page", async () => {
  await open("/w/hq/chats/team");
  await page.js(
    `dispatchEvent(new KeyboardEvent("keydown",{key:"i",code:"KeyI",altKey:true,bubbles:true}))`,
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
const talks = (test: string, said: string, tries = 80) =>
  page.wait(
    `(() => { const t = document.querySelector("[data-talk]"); return ${test}; })()`,
    said,
    tries,
  );
/** Each way a talk can look does all a talk does. */
const wear = (look: string) =>
  page.js(
    `localStorage.setItem("zerolux-talk-look",${J(look)});dispatchEvent(new Event("talk-look"))`,
  );
for (const look of ["presence", "stage", "page", "companion"]) {
  await flow(
    `talk, ${look}: one is heard, what it reads is lit, and it ends`,
    async () => {
      await open("/w/hq/console/landing");
      await wear(look);
      await page.js(`document.querySelector("[data-talk-start]").click()`);
      await talks(`t?.dataset.talk === "hearing"`, "one is not heard");
      await see("Sì, prova la prima schermata più scura", 120);
      await talks(`t?.dataset.talk === "speaking"`, "it does not speak", 120);
      await page.wait(
        look === "page" || look === "companion"
          ? `CSS.highlights.has("unread")`
          : `[...document.querySelectorAll("[data-talk] p span span")].some((one) => one.style.opacity === "0.45")`,
        "what it reads is not lit",
        60,
      );
      // Esc stops what it reads, and not its work.
      await page.js(
        `dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`,
      );
      await talks(`t && t.dataset.talk !== "speaking"`, "it goes on reading");
      await page.js(`document.querySelector("[data-talk-end]").click()`);
      await talks(`!t`, "it does not end");
      await page.wait(
        `!!document.querySelector("[data-talk-start]")`,
        "one cannot talk again",
        20,
      );
    },
  );
  await flow(
    `talk, ${look}: it goes on elsewhere, comes back, and moves to another session`,
    async () => {
      await open("/w/hq/console/landing");
      await wear(look);
      await page.js(`document.querySelector("[data-talk-start]").click()`);
      await talks(`!!t`, "it does not start");
      await page.js(
        `document.querySelector('a[href$="/console/invoices"]').click()`,
      );
      // A companion is the same everywhere: of itself it says which session it is with.
      const line =
        look === "companion"
          ? `document.querySelector('[data-talk-card]:has([aria-label^="Go to"])')`
          : `document.querySelector("[data-talk-line]")`;
      await page.wait(
        `!!${line} && (${look === "companion"} || !document.querySelector("[data-talk]"))`,
        "it is not on the window's line",
        40,
      );
      await page.js(
        `${line}.querySelector(${J(look === "companion" ? '[aria-label^="Go to"]' : "a")}).click()`,
      );
      await talks(`!!t && !${line}`, "it does not come back");
      await page.js(
        `document.querySelector('a[href$="/console/invoices"]').click()`,
      );
      await page.wait(`!!${line}`, "it is not on the window's line", 40);
      await page.wait(
        `!!document.querySelector("[data-talk-start]")`,
        "one cannot talk there",
        40,
      );
      await page.js(`document.querySelector("[data-talk-start]").click()`);
      await talks(`!!t && !${line}`, "it does not move here");
    },
  );
  await flow(
    `talk, ${look}: muted, only written, asked, and lost, each says so`,
    async () => {
      await open("/w/hq/console/landing");
      await wear(look);
      await page.js(`document.querySelector("[data-talk-start]").click()`);
      await talks(`t?.dataset.talk === "listening"`, "it does not listen");
      await click("Mute");
      await talks(`t.dataset.muted === "true"`, "it is not muted");
      await click("Unmute");
      await talks(`!t.dataset.muted`, "it stays muted");
      await click("Only write answers");
      await talks(
        `!!document.querySelector('[aria-label="Read answers aloud"]')`,
        "it goes on reading",
      );
      await click("Read answers aloud");
      for (const [what, test] of [
        ["lost", `t.dataset.talk === "lost"`],
        [
          "blocked",
          look === "page"
            ? `!!document.querySelector("form button, form a") && document.body.innerText.includes("Try again")`
            : `t.innerText.includes("Try again")`,
        ],
        ["permission", `t.dataset.talk === "speaking"`],
      ])
        await page.js(`designTalk(${J(what)})`).then(() => talks(test!, what!));
      await see("bunx playwright install webkit");
    },
  );
}
await flow("talk: a new session starts with one's voice", async () => {
  await open("/w/hq/new");
  await page.js(`document.querySelector("[data-talk-start]").click()`);
  await talks(
    `!!t && location.pathname.includes("/console/")`,
    "it does not start",
  );
});
await flow(
  "a message: what one does with it never covers what comes next",
  async () => {
    await open("/w/hq/console/drag");
    await page.wait(
      `(() => {
        const bars = [...document.querySelectorAll('[role=tabpanel] [class*="group/message"] time')].map((e) => e.parentElement);
        const under = (bar) => {
          let at = bar.closest('[class*="group/message"]');
          while (at && !at.nextElementSibling) at = at.parentElement;
          return at?.nextElementSibling;
        };
        return bars.length > 1 && bars.every((bar) => {
          const next = under(bar)?.getBoundingClientRect();
          return !next?.height || bar.getBoundingClientRect().bottom <= next.top + 0.5;
        });
      })()`,
      "a bar is over what comes next",
      40,
    );
  },
);
await flow(
  "a view's buttons: its edge opens and closes what is beside, its name its menu",
  async () => {
    const on = (key: string, yes: boolean) =>
      page.wait(
        `document.querySelector('[data-view-rail] [data-beside="${key}"]')?.getAttribute("aria-pressed") === "${yes}"`,
        `${key} is ${yes ? "closed" : "open"}`,
        30,
      );
    const keys = () =>
      page.js(
        `[...document.querySelectorAll('[data-view-rail] [data-beside]')].map((e) => e.dataset.beside)`,
      ) as Promise<string[]>;
    await open("/w/hq/console/drag");
    const all = await keys();
    // Each opens its own, one at a time, and the buttons stay where they are.
    const places = `JSON.stringify([...document.querySelectorAll('[data-view-rail] [data-beside]')].map((e) => Math.round(e.getBoundingClientRect().y)))`;
    const before = await page.js(places);
    for (const key of all) {
      await page.js(`document.querySelector('[data-beside="${key}"]').click()`);
      await on(key, true);
      for (const other of all) if (other !== key) await on(other, false);
    }
    if ((await page.js(places)) !== before)
      throw new Error("the buttons moved");
    await click("Close panel");
    await on(all.at(-1)!, false);
    // Its name opens its menu; renaming writes in its place, and Esc leaves it as it was.
    await click("Drop images anywhere in a session, session actions");
    await click("Rename");
    await page.wait(
      `document.activeElement?.getAttribute("aria-label") === "Session title"`,
      "not writing its name",
      30,
    );
    await page.js(
      `document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`,
    );
    await see("Drop images anywhere in a session");
    await click("Drop images anywhere in a session, session actions");
    await click("Rename");
    await page.js(`document.activeElement.select()`);
    await page.type("Images in the whole session");
    for (const type of ["keyDown", "keyUp"])
      await page.call("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" && { text: "\r" }),
      });
    await page.wait(
      `document.querySelector("[data-view-head] h1")?.innerText === "Images in the whole session"`,
      "not renamed",
      40,
    );
    // A chat: its threads and who is in it, one in the place of the other.
    await open("/w/hq/chats/team");
    await click("Threads");
    await on("threads", true);
    await click("About");
    await on("about", true);
    await on("threads", false);
    await click("Threads");
    await click("Bigger names");
    await page.wait(
      `location.pathname.endsWith("/chats/th1")`,
      "thread not open",
      30,
    );
    await click("Team");
    await page.wait(
      `location.pathname.endsWith("/chats/team")`,
      "not back in its chat",
      30,
    );
    await page.js(
      `[...document.querySelectorAll("[data-view-head] a")].find((e) => e.innerText.trim() === "Call").click()`,
    );
    await page.wait(`location.pathname.endsWith("/meetings")`, "no call", 30);
    // No button of a view is among the tabs.
    const among = (await page.js(
      `[...document.querySelector('[role=tablist]').parentElement.querySelectorAll("button,a")].filter((e) => !e.closest("[role=tablist]") && !["Back", "Forward", "New tab"].includes(e.ariaLabel)).length`,
    )) as number;
    if (among) throw new Error(among + " among the tabs");
  },
);

await flow(
  "meetings: one goes back to the same, with its chat and its agents",
  async () => {
    const room = () =>
      page.js(
        `new URLSearchParams(location.search).get("room")`,
      ) as Promise<string>;
    const seats = (names: string) =>
      has(
        `[...document.querySelectorAll('[aria-label="In the room"] > li')].map((e) => e.innerText.trim().split("\\n")[1]).filter((e) => !e.includes("invited")).map((e) => e.split(" ")[0]).sort().join() === ${J(names)}`,
        "not the same people",
        60,
      );
    // From the list of meetings, one press and it is live again, with who was in it.
    await open("/w/hq/meetings");
    await page.js(
      `document.querySelector('[data-meeting="meet-weekly"] button').click()`,
    );
    await seats("Ben,zero");
    await see("The three things we agreed on are in Tasks");
    const first = await room();
    await click("Leave");
    await page.wait(
      `!location.search.includes("room=") && inRooms() === 0`,
      "still in it",
      30,
    );
    await isTabs("Home, pinned | *Meetings");
    // Left and called again: the same meeting, not another one.
    await page.js(
      `document.querySelector('[data-meeting="meet-weekly"] button').click()`,
    );
    await seats("Ben,zero");
    if ((await room()) !== first) throw new Error("another meeting");
    // From its chat, the call takes its tab, and back is the chat.
    await open("/w/hq/chats/meet-store");
    await click("Call again");
    await seats("Ben,nabu");
    await isTabs("Home, pinned | *Store launch");
    await click("Back");
    await page.wait(
      `location.pathname.endsWith("/chats/meet-store")`,
      "not back in its chat",
      30,
    );
    // A new one stands apart, with the name one gives it.
    await open("/w/hq/meetings");
    await click("New meeting");
    await page.type("Names of the plans");
    for (const type of ["keyDown", "keyUp"])
      await page.call("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" && { text: "\r" }),
      });
    await page.wait(`location.search.includes("room=")`, "not started", 40);
    await see("Names of the plans");
    // A chat is called at once, with its own agents.
    await open("/w/hq/chats/dm-marta");
    await page.js(
      `[...document.querySelectorAll("[data-view-head] a")].find((e) => e.innerText.trim() === "Call").click()`,
    );
    await page.wait(`location.search.includes("room=")`, "no call", 40);
  },
);

process.exit(failed ? 1 : 0);
