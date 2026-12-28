// The basic flows, done as a person does them: clicks and keys on the app itself, each to its end.
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const page = await browser(
    `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
  ),
  base = `http://127.0.0.1:${process.env.PORT ?? 5188}`;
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
      source: `window.name="design:${scenario}"; try{ if (!sessionStorage.kept) { localStorage.clear(); sessionStorage.kept = 1; } }catch{}; window.errs=[]; addEventListener("error",e=>errs.push(e.message));`,
    })
  ).identifier;
  await page.js("try { sessionStorage.clear() } catch {}").catch(() => {});
  await page.call("Page.navigate", { url: base + path });
  await Bun.sleep(900);
};
const J = JSON.stringify;
const all = `const vis=(e)=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};const named=(n)=>[...document.querySelectorAll('button,a,[role=menuitem],[role=option],[role=menuitemradio],[role=menuitemcheckbox],[role=tab],label,summary')].filter(vis).filter(e=>(e.getAttribute('aria-label')||e.innerText||'').trim().replace(/\\s+/g,' ').replace(/^.{1,2} /,'').startsWith(n)||(e.getAttribute('aria-label')||e.innerText||'').trim().startsWith(n));`;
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
  await click("Answer");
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
    `document.querySelector('a[href$="/chats/team"]').closest('.group\\/row').querySelector('button[aria-label="Open beside"]').click()`,
  );
  await see("Much calmer");
  await see("Two images at once");
  await click("Close");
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
  await click("New");
  await click("Chat");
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
  await page.js(
    `[...document.querySelectorAll('aside button')].find(e=>e.innerText.trim().endsWith('Ben')).click()`,
  );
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
console.log(failed ? `${failed} non riusciti` : "tutti riusciti");
process.exit(failed ? 1 : 0);
