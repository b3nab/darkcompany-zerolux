// Every button and link on screen, in the page as a person opens it: does a click reach it?
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const page = await browser(
  process.env.SHELL_PATH ??
    `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
);
await page.call("Runtime.enable");
const base = `http://127.0.0.1:${process.env.PORT ?? 5192}`;
const probe = (doc: string) => `(()=>{
  const d=${doc}; if(!d) return "no document";
  const w=d.defaultView, bad=[]; let n=0;
  for (const e of d.querySelectorAll('button,a,input,textarea,[role=tab],[role=radio],[role=switch],select')) {
    const r=e.getBoundingClientRect(); if(r.width<2||r.height<2) continue;
    const x=r.x+r.width/2,y=r.y+r.height/2;
    if(x<0||y<0||x>w.innerWidth||y>w.innerHeight) continue;
    if(w.getComputedStyle(e).visibility==="hidden"||e.closest('[inert]')) continue;
    n++;
    const t=d.elementFromPoint(x,y);
    if(!(t&&(e.contains(t)||t.contains(e)&&t.closest('button,a,label')))) bad.push([(e.ariaLabel||e.innerText||e.tagName).slice(0,40).replace(/\\n/g,' '), t&&(t.tagName+'.'+String(t.className.baseVal??t.className).slice(0,90))]);
  }
  return JSON.stringify({n,bad:bad.length,all:bad,size:[w.innerWidth,w.innerHeight]},null,1);
})()`;

await page.call("Emulation.setDeviceMetricsOverride", {
  width: 1728,
  height: 1000,
  deviceScaleFactor: 1,
  mobile: false,
});
const F = `document.querySelector('iframe')`;
const only = process.argv[2];
for (const path of [
  "/w/hq/",
  "/w/hq/org",
  "/w/hq/org?view=activity",
  "/w/hq/extensions",
  "/w/hq/extensions/marketplace",
  "/w/hq/extensions/yours",
  "/w/hq/extensions/new",
  "/w/hq/extensions/nori.sentry",
  "/w/hq/console/drag",
  "/w/hq/console/relink",
  "/w/hq/console/copy",
  "/w/hq/chats/team",
  "/w/hq/meetings",
  "/w/hq/meetings?room=mt1",
  "/w/hq/meetings?room=mt1&screen=1",
  "/w/hq/x/zerolux.projects/projects",
  "/w/hq/x/zerolux.mail/mail",
  "/w/hq/usage",
  "/w/hq/settings",
  "/w/hq/org/hire",
]) {
  if (only && !path.includes(only)) continue;
  await page.js(`sessionStorage.clear()`).catch(() => {});
  await page.call("Page.navigate", { url: base + "/design" });
  await Bun.sleep(1500);
  await page.js(
    `sessionStorage.setItem("stage-home", JSON.stringify({path:${JSON.stringify(path)}}))`,
  );
  await page.call("Page.reload");
  await Bun.sleep(3500);
  const r = JSON.parse(
    (await page.js(probe(`${F}?.contentDocument`))) as string,
  );
  const by: Record<string, string[]> = {};
  for (const [name, over] of r.all) (by[over ?? "nothing"] ??= []).push(name);
  console.log(
    path,
    r.n,
    r.bad,
    Object.entries(by)
      .map(([k, v]) => `\n    ${k}\n       ${v.slice(0, 9).join(" · ")}`)
      .join(""),
  );
}
process.exit(0);
