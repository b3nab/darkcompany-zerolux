// Builds the app on the design's kernel and serves it on this computer only.
import { $ } from "bun";
const web = `${import.meta.dir}/..`,
  out = `${import.meta.dir}/out`;
export async function build() {
  await $`bun x --bun tailwindcss -i src/index.css -o generated/app.css`
    .cwd(web)
    .quiet();
  if (!(await Bun.file(`${web}/generated/renderer/code.js`).exists()))
    await $`bun run renderer`.cwd(web).quiet();
  const made = await Bun.build({
    entrypoints: [
      `${import.meta.dir}/app.html`,
      `${import.meta.dir}/index.html`,
    ],
    outdir: out,
    target: "browser",
    publicPath: "/",
    define: { "process.env.NODE_ENV": '"production"' },
    minify: false,
    sourcemap: "none",
    plugins: [
      {
        name: "design",
        setup(b) {
          b.onLoad({ filter: /src\/desktop\.ts$/ }, async ({ path }) => ({
            loader: "ts",
            contents: (await Bun.file(path).text()).replace(
              /export function useTrafficLightsInset\(\)[^{]*\{/,
              'export function useTrafficLightsInset() {\n  if (window.name.includes(":mac")) return true;',
            ),
          }));
          b.onLoad({ filter: /src\/talk-engine\.ts$/ }, () => ({
            loader: "ts",
            contents: 'export { createTalks } from "../design/talk";',
          }));
          b.onResolve({ filter: /^livekit-client$/ }, () => ({
            path: `${import.meta.dir}/livekit.ts`,
          }));
        },
      },
    ],
  });
  // The extensions' views, as `zerolux ext build` makes them.
  for (const [eid, dir, names] of [
    ["projects", "projects", ["projects", "tasks", "message"]],
    ["storage", "storage", ["files", "shared"]],
    ["mail", "mail", ["mail", "calendar"]],
    ["git", "git", ["changes"]],
  ] as const)
    for (const name of names) {
      const file = `${out}/ext/zerolux.${eid}/ui/native/${name}.js`;
      await $`bun build --production --format=cjs --target=browser --external react --external react/jsx-runtime --external @zerolux/ui --outfile ${file} ui/src/${name}.tsx`
        .cwd(`${web}/../../marketplace/${dir}`)
        .quiet();
      await Bun.write(
        file,
        `globalThis.__zeroluxModule("ui/native/${name}.js", function (module, exports, require) {\n${await Bun.file(file).text()}\n});\n`,
      );
    }
  await $`mkdir -p ${out}/talk && cp ${import.meta.dir}/talk/*.m4a ${out}/talk/`
    .nothrow()
    .quiet();
  await Bun.write(
    `${out}/design-screen.png`,
    Bun.file(`${import.meta.dir}/screen.png`),
  );
  if (!made.success) throw new AggregateError(made.logs, "build");
}
await Bun.build({ entrypoints: [`${web}/src/fonts.css`], outdir: out });
/** The phone's app, as Expo makes it for a browser. */
export const phone = () =>
  $`bun x --bun expo export --platform web --output-dir ${out}/phone`
    .cwd(`${web}/../mobile`)
    .env({ ...process.env, ZEROLUX_DESIGN: "1", CI: "1" })
    .quiet();
if (process.argv[2] === "phone") {
  await phone();
  process.exit(0);
}
await build();
if (process.argv[2] === "build") process.exit(0);
// `watch`: built again by a `serve.ts build`, served as it is.
const port = Number(process.env.PORT ?? 5192);
Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const pathname = new URL(request.url).pathname.replace(
      /^\/w\/[^/]+(?=\/ext\/)/,
      "",
    );
    const file = Bun.file(out + pathname);
    if (pathname !== "/" && !pathname.endsWith("/") && (await file.exists()))
      return new Response(file);
    const page = pathname.startsWith("/phone")
      ? "phone/index"
      : pathname === "/design"
        ? "index"
        : "app";
    return new Response(Bun.file(`${out}/${page}.html`), {
      headers: { "content-type": "text/html" },
    });
  },
});
console.log(`http://127.0.0.1:${port}/design`);
