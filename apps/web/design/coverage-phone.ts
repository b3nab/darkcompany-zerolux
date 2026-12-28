// Every screen of the phone's app, from its own routes: each opens, says something and breaks nothing.
import { Glob } from "bun";
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const app = `${import.meta.dir}/../../mobile/app`;
/** What each screen with a parameter opens on, and the state it needs. */
const on: Record<string, string> = {
  "/accounts/[id]": "/accounts/mac",
  "/action": "/action?extension=zerolux.projects&name=create_task",
  "/agent/[id]": "/agent/zero",
  "/background-command/[id]": "/background-command/bg1?session=drag",
  "/background/[id]": "/background/drag",
  "/chat/[id]": "/chat/team",
  "/consent": "/consent?id=nori.sentry",
  "/extensions/[id]": "/extensions/zerolux.projects",
  "/file/[id]": "/file/drag?path=apps/web/src/Console.tsx",
  "/files/[id]": "/files/drag",
  "/member/[id]": "/member/zero",
  "/native/[id]":
    "/native/nat1?title=Tidy%20the%20shell%20scripts&harness=claude-code&folder=~/shell",
  "/piece": "/piece?extension=zerolux.projects&name=projects&space=page",
  "/produced/[id]": "/produced/drag",
  "/session/[id]": "/session/drag",
  "/settings/computer/[id]": "/settings/computer/mac",
  "/sign-in": "/sign-in?host=mac&harness=claude-code&name=Claude%20Code",
  "/subagent/[id]": "/subagent/drag?agent=sub1",
  "/terminal/[id]": "/terminal/drag",
};
/** Seen only without a sign-in or a workspace. */
const outside = ["/auth", "/connect", "/start"];
const routes = [...new Glob("**/*.tsx").scanSync(app)]
  .filter((file) => !file.endsWith("_layout.tsx"))
  .map(
    (file) =>
      `/${file
        .replace(/\.tsx$/, "")
        .replace(/\(tabs\)\//, "")
        .replace(/(^|\/)index$/, "")}`,
  )
  .sort();
const page = await browser(
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
);
await page.call("Emulation.setDeviceMetricsOverride", {
  width: 393,
  height: 852,
  deviceScaleFactor: 1,
  mobile: true,
});
let set = "",
  bad = 0;
const base = `http://127.0.0.1:${process.env.PORT ?? 5192}/phone`;
const names: string[] = [];
for (const route of routes) {
  const path = on[route] ?? route;
  if (path.includes("[")) {
    console.log("NO  ", route, "· no example of it");
    bad++;
    continue;
  }
  const scenario = outside.includes(route) ? "signin" : "full";
  if (set)
    await page.call("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: set,
    });
  set = (
    await page.call("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.name="design:${scenario}:phone"; try{localStorage.clear();sessionStorage.clear()${route === "/connect" ? ";localStorage.setItem('secure:kernels',JSON.stringify({kernels:[],workspaces:[],current:null}))" : ""}}catch{}; window.errs=[]; addEventListener("error",e=>/ResizeObserver/.test(e.message)||errs.push(e.message)); addEventListener("unhandledrejection",e=>errs.push(String(e.reason?.message??e.reason)));`,
    })
  ).identifier;
  await page.call("Page.navigate", {
    url: base + (outside.includes(route) ? "/" : path),
  });
  await Bun.sleep(4200);
  const { words, errs, at, unknown } = (await page.js(
    `({words:document.body.innerText.trim().length,errs:window.errs,at:location.pathname,unknown:[...(window.unknownRoutes??[])]})`,
  )) as { words: number; errs: string[]; at: string; unknown: string[] };
  const name = `cover-${route.replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "") || "home"}`;
  names.push(name);
  const { data } = await page.call("Page.captureScreenshot", { format: "png" });
  await Bun.write(
    `${import.meta.dir}/shots/${name}.png`,
    Buffer.from(data, "base64"),
  );
  if (errs.length || words < 12 || unknown.length) {
    bad++;
    console.log(
      "NO  ",
      route,
      "·",
      errs[0] ?? (unknown.join() || `only ${words} letters`),
      at,
    );
  }
}
await Bun.write(`${import.meta.dir}/shots/cover.txt`, names.join(" "));
console.log(`${routes.length} schermate, ${bad} da guardare`);
process.exit(bad ? 1 : 0);
