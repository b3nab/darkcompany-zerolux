// Every button and link of a page pressed with the mouse, each from a fresh page as Ben opens it: which do nothing?
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const page = await browser(
  process.env.SHELL_PATH ??
    `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
);
await page.call("Runtime.enable");
const base = `http://127.0.0.1:${process.env.PORT ?? 5192}`;
/** `PHONE=1`: the phone's app. */
const phone = !!process.env.PHONE;
await page.call("Emulation.setDeviceMetricsOverride", {
  width: phone ? 393 : 1440,
  height: phone ? 852 : 900,
  deviceScaleFactor: 1,
  mobile: phone,
});
await page.call("Page.addScriptToEvaluateOnNewDocument", {
  source: `window.name="design:full:${phone ? "phone" : "mac"}"; localStorage.clear(); sessionStorage.clear(); window.errs=[]; addEventListener("error",e=>/ResizeObserver/.test(e.message)||errs.push(e.message)); addEventListener("unhandledrejection",e=>errs.push(String(e.reason?.message??e.reason)));`,
});
const LIST = `const els=[...document.querySelectorAll('${phone ? "[role=button],[role=tab],[role=radio],[role=checkbox],[role=switch],[role=link],a,input[type=checkbox]" : "button,a,[role=tab],[role=radio],[role=switch],summary"}')].filter(e=>{const r=e.getBoundingClientRect();return r.width>1&&r.height>1&&!e.closest('[inert],[aria-hidden=true]')&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&getComputedStyle(e).visibility!=='hidden'});`;
const open = async (path: string) => {
  await page.call("Page.navigate", { url: base + path });
  await page.wait(
    phone
      ? `document.querySelectorAll('[role=button]').length>3`
      : `!!document.querySelector('button[aria-label="Ben"], textarea')`,
    "not drawn",
    80,
  );
  await Bun.sleep(phone ? 2600 : 900);
};
const seen = new Set<string>();
for (const path of process.argv.slice(2)) {
  await open(path);
  const names = (await page.js(
    `(()=>{${LIST}return els.map(e=>e.tagName+'|'+(e.ariaLabel||e.innerText||e.title||'').trim().replace(/\\s+/g,' ').slice(0,60)+'|'+(e.getAttribute('aria-pressed')||e.getAttribute('aria-checked')||e.getAttribute('aria-selected')||e.getAttribute('aria-current')||''))})()`,
  )) as string[];
  let n = 0;
  for (const [i, name] of names.entries()) {
    if (seen.has(name)) continue;
    // One stroke of activity in eight: they are all the same button.
    if (/, \d\d:\d\d\|$/.test(name) && i % 8) continue;
    seen.add(name);
    await open(path);
    const at = (await page.js(
      `(()=>{${LIST}const e=els[${i}];if(!e)return null;window.target=e;window.got=0;e.scrollIntoView({block:'center'});e.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-1}));addEventListener('click',c=>{if(e.contains(c.target)||c.target.contains(e))got=1},true);const r=e.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const t=document.elementFromPoint(x,y);window.moved=0;window.was=location.href+history.length;new MutationObserver(l=>moved+=l.length).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-pressed','aria-checked','aria-selected','aria-expanded','aria-current','data-checked','hidden','class','style','value']});return {x,y,hit:!!t&&(e.contains(t)||t.contains(e)),over:t&&t.tagName+'.'+String(t.className.baseVal??t.className).slice(0,70)}})()`,
    )) as any;
    if (!at) continue;
    // What moves under the pointer is aimed at again, just before.
    await Bun.sleep(200);
    Object.assign(
      at,
      await page.js(
        `(()=>{const r=target.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const t=document.elementFromPoint(x,y);moved=0;return {x,y,hit:!!t&&(target.contains(t)||t.contains(target)),over:t&&t.tagName+'.'+String(t.className.baseVal??t.className).slice(0,70)}})()`,
      ),
    );
    n++;
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
      await page.call("Input.dispatchMouseEvent", {
        type,
        x: at.x,
        y: at.y,
        button: type === "mouseMoved" ? "none" : "left",
        clickCount: 1,
      });
    await Bun.sleep(350);
    const r = (await page
      .js(
        `({got:window.got,nav:location.href+history.length!==was,moved,errs,focus:document.activeElement?.tagName})`,
      )
      .catch(() => ({ nav: true, moved: 1, errs: [] }))) as any;
    if (!at.hit) console.log(`COVERED  ${path}  ${name}  by ${at.over}`);
    else if (r.errs.length)
      console.log(`ERROR    ${path}  ${name}  ${r.errs[0]}`);
    else if (!r.nav && r.moved < 1)
      console.log(
        `NOTHING  ${path}  ${name}  ${r.got ? "the click arrives" : "the click does not arrive"}`,
      );
  }
  console.log(`-- ${path}: ${n} premuti`);
}
process.exit(0);
