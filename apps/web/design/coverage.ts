// Every operation of the harnesses' public interfaces has a place in the design, or a reason not
// to: read from the Agent SDK's types, from what `codex app-server generate-ts` writes, and from
// pi's documentation.
import { $ } from "bun";
import { apart, functions } from "./functions";
const root = `${import.meta.dir}/../../..`;
const sdk = (
  await $`ls -d ${root}/node_modules/.bun/${{ raw: "@anthropic-ai+claude-agent-sdk@*" }}/node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`.text()
)
  .trim()
  .split("\n")[0]!;
const types = (await Bun.file(sdk).text()).replaceAll("\r\n", "\n");
const query = types.slice(types.indexOf("export declare interface Query "));
const claude = [
  ...query
    .slice(0, query.indexOf("\n}\n"))
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(/\n {4}(\w+)\??\(/g),
].map((m) => m[1]!);
const at = `/tmp/zl-codex-types`;
// The experimental ones too: the kernel asks for them.
await $`codex app-server generate-ts --experimental --out ${at}`.quiet();
const codex = [
  ...(await Bun.file(`${at}/ClientRequest.ts`).text()).matchAll(
    /"method": "([^"]+)"/g,
  ),
].map((m) => m[1]!);
const pi = (
  await $`ls -d ${process.env.HOME}/.pi/agent/install/releases/${{ raw: "*" }}/node_modules/@earendil-works/pi-coding-agent/docs`.text()
)
  .trim()
  .split("\n")
  .at(-1)!;
const rpc = [
  ...(await Bun.file(`${pi}/rpc-commands.md`).text()).matchAll(/^### (\w+)$/gm),
].map((m) => m[1]!);
const slash = [
  ...(await Bun.file(`${pi}/slash-commands.md`).text()).matchAll(
    /^\| `(\/[\w-]+)/gm,
  ),
].map((m) => m[1]!);
const placed = new Set(
  functions.flatMap(([, list]) =>
    list.flatMap((one) => one.from?.split(" ") ?? []),
  ),
);
const left = new Set(Object.keys(apart).flatMap((names) => names.split(" ")));
let missing = 0;
for (const [who, all] of [
  ["Claude Agent SDK", claude],
  ["Codex app-server", codex],
  ["pi RPC", rpc],
  ["pi comandi", slash],
] as const) {
  const without = [...new Set(all)].filter(
    (name) => !placed.has(name) && !left.has(name),
  );
  missing += without.length;
  console.log(
    `${who}: ${new Set(all).size} operazioni, ${without.length ? `senza posto: ${without.join(" ")}` : "tutte con un posto o un motivo"}`,
  );
}
const all = functions.flatMap(([, list]) => list);
const count = (has: string) =>
  all.flatMap((one) => one.has).filter((one) => one === has).length;
console.log(
  `${all.length} funzioni; per harness: ${count("seen")} viste con l'harness vero, ${count("app")} nell'app, ${count("new")} da collegare; ${all.filter((one) => !one.phone).length} non sull'iPhone`,
);
process.exit(missing ? 1 : 0);
