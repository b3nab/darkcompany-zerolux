/**
 * The local marketplace, for development: each extension in `marketplace/`, built for this
 * computer, and each content package grouped under it (`marketplace/content/characters/…`),
 * packed and signed with a development key kept in the data folder, and listed in
 * `marketplace/index.json` there, which a kernel run from this checkout reads. It never reaches
 * a marketplace in production. Run it again after changing an extension: a new build is offered
 * as an update, even at the same version. Each version lists its card, with its icon, images,
 * video, README and CHANGELOG beside its package.
 *
 *   bun run marketplace [--data-dir .zerolux]
 */
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const flag = process.argv.indexOf("--data-dir");
const dataDir = resolve(root, flag >= 0 ? process.argv[flag + 1]! : ".zerolux");
const out = join(dataDir, "marketplace");
const packages = join(out, "packages");
const key = join(out, "zerolux.key.json");

/** This computer, as kernel modules are named for it. */
const platform = `${
  { darwin: "macos", win32: "windows" }[process.platform as string] ??
  process.platform
}-${{ arm64: "aarch64", x64: "x86_64" }[process.arch as string] ?? process.arch}`;

async function zerolux(...args: string[]) {
  const run = Bun.spawn(
    ["cargo", "run", "-q", "-p", "zerolux", "--", ...args],
    {
      cwd: root,
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const text = await new Response(run.stdout).text();
  if ((await run.exited) !== 0)
    throw new Error(`zerolux ${args.join(" ")} failed`);
  return text.trim();
}

// Its folder keeps the development key: private to this system user, as a key's folder must be.
await mkdir(out, { recursive: true, mode: 0o700 });
await chmod(out, 0o700);
if (!existsSync(key)) await zerolux("ext", "key", "zerolux", "--out", key);
const publicKey = JSON.parse(await readFile(key, "utf8")).public as string;

/** What the index lists of a manifest. */
interface Manifest {
  extension: {
    id: string;
    name: string;
    version: string;
    publisher: string;
    description?: string;
    kernel?: string;
    uses?: string[];
  };
  kernel?: unknown;
  process?: unknown;
  content?: { for: string };
}

/** The folders under `dir` with a manifest: an extension, or content grouped in folders. */
async function* folders(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "node_modules") continue;
    const folder = join(dir, entry.name);
    if (existsSync(join(folder, "zerolux-extension.toml"))) yield folder;
    else yield* folders(folder);
  }
}

await rm(packages, { recursive: true, force: true });
await mkdir(packages, { recursive: true });
const extensions = [];
for await (const folder of folders(join(root, "marketplace"))) {
  const manifest = Bun.TOML.parse(
    await readFile(join(folder, "zerolux-extension.toml"), "utf8"),
  ) as Manifest;
  const { id, version } = manifest.extension;
  const kernel = Boolean(manifest.kernel);
  if (kernel || existsSync(join(folder, "ui/src")))
    await zerolux("ext", "build", folder);
  const said = (
    await zerolux("ext", "pack", folder, "--key", key, "--out", packages)
  ).split("\n");
  const packed = said[0]!;
  // Its card, and the files it shows, beside its package in the index.
  const cardFile = said.find((line) => line.startsWith("card "))?.slice(5);
  const sha256 = new Bun.CryptoHasher("sha256")
    .update(await readFile(packed))
    .digest("hex");
  // A kernel module is built for this computer only; anything else runs anywhere.
  const target = kernel ? platform : "any";
  const file = `${id}-${version}-${target}.zlx`;
  await rename(packed, join(packages, file));
  const parts = [
    ...(kernel ? ["kernel"] : []),
    ...(manifest.process ? ["process"] : []),
    ...(manifest.content ? ["content"] : []),
    ...(existsSync(join(folder, "ui/native")) ? ["interface"] : []),
  ];
  // What it asks of the kernel, as its manifest says: shown before it is installed.
  const uses = manifest.extension.uses ?? [];
  let card: Record<string, unknown> | undefined;
  if (cardFile) {
    card = JSON.parse(await readFile(cardFile, "utf8"));
    const into = join(packages, id, version);
    const assets = [
      card!.icon,
      card!.icon_dark,
      card!.readme,
      card!.changelog,
      ...((card!.media as unknown[]) ?? []),
    ].filter(Boolean) as { name: string; url?: string }[];
    for (const asset of assets) {
      await mkdir(dirname(join(into, asset.name)), { recursive: true });
      await rename(join(dirname(cardFile), asset.name), join(into, asset.name));
      asset.url = `packages/${id}/${version}/${asset.name}`;
    }
    await rm(dirname(cardFile), { recursive: true, force: true });
  }
  extensions.push({
    id,
    name: manifest.extension.name,
    description: manifest.extension.description ?? "",
    publisher: manifest.extension.publisher,
    versions: [
      {
        version,
        kernel: manifest.extension.kernel,
        parts,
        ...(uses.length ? { uses } : {}),
        // Content says which extension opens it, as its manifest does.
        ...(manifest.content ? { content: { for: manifest.content.for } } : {}),
        packages: { [target]: { url: `packages/${file}`, sha256 } },
        ...(card ? { card } : {}),
      },
    ],
  });
  console.log(`${id} ${version} (${parts.join(", ")})`);
}
await writeFile(
  join(out, "index.json"),
  JSON.stringify(
    {
      name: "Local marketplace",
      publishers: { zerolux: { key: publicKey } },
      extensions,
    },
    null,
    2,
  ),
);
console.log(join(out, "index.json"));
