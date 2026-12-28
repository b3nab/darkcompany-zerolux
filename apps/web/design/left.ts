// Today's files with controls that the new window no longer draws: each of their controls must have its place elsewhere.
const src = new URL("../src/", `file://${import.meta.dir}/`).pathname,
  seen = new Set<string>(),
  names = new Map<string, string>();
const controls = JSON.parse(
  await Bun.file(
    "/Users/benab/github/darkcompany-zerolux/.zerolux/storage/zero/work/20261227/simpler/controls.json",
  ).text(),
) as Record<string, string[]>;
async function visit(path: string) {
  if (seen.has(path)) return;
  seen.add(path);
  const text = await Bun.file(path).text();
  for (const m of text.matchAll(/(?:from|import)\s*\(?\s*"([.@][^"]+)"/g)) {
    const at = m[1]!.startsWith("@/")
      ? src + m[1]!.slice(2)
      : m[1]!.startsWith(".")
        ? new URL(m[1]!, `file://${path}`).pathname
        : "";
    if (!at) continue;
    for (const end of ["", ".tsx", ".ts"])
      if (/\.tsx?$/.test(at + end) && (await Bun.file(at + end).exists())) {
        await visit(at + end);
        break;
      }
  }
}
await visit(src + "main.tsx");
for (const [file, list] of Object.entries(controls))
  if (
    file.startsWith("apps/web/src/") &&
    !seen.has(src + file.slice("apps/web/src/".length))
  )
    console.log(file, "→", list.join(" | "));
