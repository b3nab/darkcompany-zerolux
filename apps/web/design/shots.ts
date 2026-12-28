// Pictures of the design: name=path[@scenario][:width x height][#dark] …  With `do=` a script runs first.
import { browser } from "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/fixtures/pi-sign-in/cdp.ts";
const page = await browser(
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1194/chrome-mac/headless_shell`,
  ...((process.env.GL
    ? [
        [
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
          "--ignore-gpu-blocklist",
        ],
      ]
    : []) as any),
);
const jobs = JSON.parse(await Bun.file(process.argv[2]!).text()) as {
  name: string;
  path: string;
  scenario?: string;
  size?: [number, number];
  dark?: boolean;
  do?: string[];
  wait?: number;
  /** With the tabs of a day under way. */
  tabs?: boolean;
  icons?: boolean;
  over?: string;
}[];
const one = (id: string, path: string, pinned?: boolean) => ({
  id,
  paths: [path],
  at: 0,
  ...(pinned && { pinned }),
});
const TABS = {
  groups: [
    [
      one("t1", "/console/models", true),
      one("t2", "/"),
      one("t3", "/console/drag"),
      one("t4", "/chats/team"),
      one("t5", "/console/relink"),
    ],
  ],
  front: ["t2"],
  focus: 0,
  closed: [],
};
const base = `http://127.0.0.1:${process.env.PORT ?? 5192}`;
await Bun.$`mkdir -p ${import.meta.dir}/shots`;
await page.call("Runtime.enable");
let set = "";
for (const j of jobs) {
  const [width, height] = j.size ?? [1440, 900];
  await page.call("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 700,
  });
  await page.call("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: j.dark ? "dark" : "light" },
    ],
  });
  if (set)
    await page.call("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: set,
    });
  set = (
    await page.call("Page.addScriptToEvaluateOnNewDocument", {
      source: `if (window === top) window.name = "design:${j.scenario ?? "full"}${j.tabs ? ":mac" : ""}${j.path.startsWith("/phone") ? ":phone" : ""}"; try { localStorage.clear(); sessionStorage.clear(); if (${JSON.stringify(!!j.icons)}) localStorage.setItem('zerolux-bar', '"icons"'); if (${JSON.stringify(!!j.tabs)}) localStorage.setItem('zerolux-browse:hq', ${JSON.stringify(JSON.stringify(TABS))}); } catch {} window.errs = []; addEventListener("error", (e) => errs.push(e.message)); addEventListener("unhandledrejection", (e) => errs.push(String(e.reason)));`,
    })
  ).identifier;
  await page.call("Page.navigate", { url: `${base}${j.path}` });
  await Bun.sleep(j.wait ?? 1500);
  for (const step of j.do ?? []) {
    await page.js(step);
    await Bun.sleep(450);
  }
  // The pointer rests on something, and what it opens shows.
  if (j.over) {
    const at = (await page.js(
      `(()=>{const r=document.querySelector(${JSON.stringify(j.over)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    )) as any;
    await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    await Bun.sleep(900);
  }
  const { data } = await page.call("Page.captureScreenshot", { format: "png" });
  await Bun.write(
    `${import.meta.dir}/shots/${j.name}.png`,
    Buffer.from(data, "base64"),
  );
  const said = await page.js(
    `JSON.stringify({ e: window.errs?.slice(0, 4), u: [...(window.unknownRoutes ?? [])] })`,
  );
  if (said !== '{"e":[],"u":[]}') console.log(j.name, said);
}
await (page as any).close?.();
process.exit(0);
