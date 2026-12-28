// Builds the app on the design's kernel and serves it on this computer only.
import { $ } from "bun";
const web = `${import.meta.dir}/..`, out = `${import.meta.dir}/out`;
export async function build() {
  await $`bun x --bun tailwindcss -i src/index.css -o generated/app.css`.cwd(web).quiet();
  if (!(await Bun.file(`${web}/generated/renderer/code.js`).exists())) await $`bun run renderer`.cwd(web).quiet();
  const made = await Bun.build({ entrypoints: [`${import.meta.dir}/app.html`, `${import.meta.dir}/index.html`], outdir: out, target: "browser", publicPath: "/", define: { "process.env.NODE_ENV": '"production"' }, minify: false, sourcemap: "none", plugins: [{ name: "design", setup(b) { b.onResolve({ filter: /^livekit-client$/ }, () => ({ path: `${import.meta.dir}/livekit.ts` })); } }] });
  if (!made.success) throw new AggregateError(made.logs, "build");
}
await build();
if (process.argv[2] === "build") process.exit(0);
const port = Number(process.env.PORT ?? 5188);
Bun.serve({ hostname: "127.0.0.1", port, async fetch(request) {
  const { pathname } = new URL(request.url); const file = Bun.file(out + pathname);
  if (pathname !== "/" && !pathname.endsWith("/") && (await file.exists())) return new Response(file);
  return new Response(Bun.file(`${out}/${pathname === "/design" ? "index" : "app"}.html`), { headers: { "content-type": "text/html" } });
} });
console.log(`http://127.0.0.1:${port}/design`);
