// The design's kernel over HTTP, for the native app in the simulator: `bun design/server.ts`.
const port = Number(process.env.PORT ?? 4319);
const kept = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  };
};
Object.assign(globalThis, {
  window: globalThis,
  name: `design:${process.env.SCENARIO ?? "full"}:phone`,
  location: new URL(`http://127.0.0.1:${port}/`),
  localStorage: kept(),
  sessionStorage: kept(),
});
const real = globalThis.fetch;
await import("../../web/design/routes");
const kernel = globalThis.fetch;
globalThis.fetch = real;
const out = `${import.meta.dir}/../../web/design/out`;
Bun.serve({
  hostname: "127.0.0.1",
  port,
  idleTimeout: 30,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const bare = pathname.replace(/^\/w\/[^/]+/, "");
    if (!bare.startsWith("/api/")) return new Response(Bun.file(out + bare));
    const body = await request.text();
    const answer = await kernel(request.url, {
      method: request.method,
      ...(body && { body }),
    });
    const headers = new Headers(answer.headers);
    if (/\/auth\/sign-(in|up)\//.test(pathname))
      headers.set("set-auth-token", "design");
    return new Response(answer.body, { status: answer.status, headers });
  },
});
console.log(`http://127.0.0.1:${port}`);
