import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clean, operations, type Bucket, type Listed } from "./provider.ts";

/** A bucket kept in memory, listed as S3 lists. */
function memory() {
  const objects = new Map<string, Uint8Array>();
  const bucket: Bucket = {
    file(key: string) {
      const blob = new Blob([
        (objects.get(key) ?? new Uint8Array()) as Uint8Array<ArrayBuffer>,
      ]);
      return Object.assign(blob, {
        write: async (data: Blob | string) =>
          void objects.set(
            key,
            typeof data === "string"
              ? new TextEncoder().encode(data)
              : new Uint8Array(await data.arrayBuffer()),
          ),
        delete: async () => void objects.delete(key),
        exists: async () => objects.has(key),
        stat: async () => ({
          size: objects.get(key)?.length ?? 0,
          lastModified: new Date(7),
          type: "",
        }),
      });
    },
    async list({ prefix = "", delimiter, maxKeys = 1000, continuationToken }) {
      const keys = [...objects.keys()]
        .filter((key) => key.startsWith(prefix))
        .sort();
      const listed: Listed = { contents: [], commonPrefixes: [] };
      const folders = new Set<string>();
      for (const key of keys) {
        const rest = key.slice(prefix.length);
        const cut = delimiter ? rest.indexOf(delimiter) : -1;
        if (cut >= 0 && cut < rest.length - 1) {
          folders.add(prefix + rest.slice(0, cut + 1));
          continue;
        }
        if (cut >= 0) folders.add(prefix + rest);
        listed.contents!.push({ key, size: objects.get(key)!.length });
      }
      listed.commonPrefixes = [...folders].map((folder) => ({
        prefix: folder,
      }));
      // By pages, as a bucket lists: the next one's token is where it starts.
      const from = Number(continuationToken ?? 0);
      const all = listed.contents!;
      listed.contents = all.slice(from, from + maxKeys);
      if (from + maxKeys < all.length) {
        listed.isTruncated = true;
        listed.nextContinuationToken = String(from + maxKeys);
      }
      return listed;
    },
  };
  return { objects, bucket };
}

test("a location shows its bucket's folder as it is, and changes it there", async () => {
  const folder = await mkdtemp(join(tmpdir(), "zl-s3-"));
  try {
    const { objects, bucket } = memory();
    const provider = operations(() => folder);
    const config = { bucket: "b", prefix: "team/" };
    objects.set("team/report.pdf", new Uint8Array([1, 2, 3]));
    objects.set("team/plans/q3.md", new TextEncoder().encode("q3"));
    objects.set("elsewhere.txt", new Uint8Array());
    expect((await provider.list(bucket, config, "")).entries).toEqual([
      { name: "plans", path: "plans", kind: "folder" },
      expect.objectContaining({
        name: "report.pdf",
        path: "report.pdf",
        kind: "file",
        size: 3,
      }),
    ]);
    // Written where it is named, read back as a copy.
    const source = join(folder, "upload");
    await writeFile(source, "notes");
    const written = await provider.write(
      bucket,
      config,
      "plans/notes.txt",
      source,
    );
    expect(written).toMatchObject({
      path: "plans/notes.txt",
      kind: "file",
      size: 5,
    });
    const read = await provider.read(bucket, config, "plans/notes.txt");
    expect(read.temporary).toBe(true);
    expect(await readFile(read.path, "utf8")).toBe("notes");
    // An empty folder stays, as a marker.
    await provider.mkdir(bucket, config, "empty");
    expect(objects.has("team/empty/")).toBe(true);
    expect(await provider.stat(bucket, config, "empty")).toMatchObject({
      kind: "folder",
    });
    expect((await provider.search(bucket, config, "NOTES")).entries).toEqual([
      expect.objectContaining({ path: "plans/notes.txt" }),
    ]);
    // A folder goes with what it holds.
    await provider.delete(bucket, config, "plans");
    expect([...objects.keys()].sort()).toEqual([
      "elsewhere.txt",
      "team/empty/",
      "team/report.pdf",
    ]);
    await expect(provider.stat(bucket, config, "plans")).rejects.toThrow();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a search looks at every object, a page at a time, and reaches every match", async () => {
  const folder = await mkdtemp(join(tmpdir(), "zl-s3-"));
  try {
    const { objects, bucket } = memory();
    const provider = operations(() => folder);
    const config = { bucket: "b", prefix: "team/" };
    for (let index = 0; index < 2_500; index++)
      objects.set(
        `team/logs/${String(index).padStart(5, "0")}.txt`,
        new Uint8Array(),
      );
    objects.set("team/z/needle.md", new Uint8Array());
    for (let index = 0; index < 230; index++)
      objects.set(`team/z/many-${index}.md`, new Uint8Array());
    const one = await provider.search(bucket, config, "needle");
    expect(one.entries.map((entry) => entry.path)).toEqual(["z/needle.md"]);
    expect(one.next).toBeUndefined();
    const first = await provider.search(bucket, config, "many-");
    expect(first.entries.length).toBe(200);
    const rest = await provider.search(bucket, config, "many-", first.next);
    expect(rest.next).toBeUndefined();
    const all = new Set(
      [...first.entries, ...rest.entries].map((entry) => entry.path),
    );
    expect(all.size).toBe(230);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a path names exactly what it names, never leaving its location", () => {
  expect(clean("a//b/")).toBe("a/b");
  expect(clean(" notes.md")).toBe(" notes.md");
  expect(() => clean("a/../b")).toThrow();
});
