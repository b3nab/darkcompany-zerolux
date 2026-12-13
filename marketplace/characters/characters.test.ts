import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { characters } from "./main.ts";
import { serve } from "./zerolux.ts";

const icon = (sha256: string) => ({
  name: "preview.png",
  sha256,
  size: 4,
  kind: "icon",
  url: `/api/extensions/assets/${sha256}`,
});

const json = (format = 1, author = "designer-a") =>
  JSON.stringify({
    format,
    entry: "character.js",
    ...(author && { author }),
    kind: "meerkat",
    style: "soft vector, fur",
    gait: "walk",
    states: ["idle", "working"],
  });

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "characters-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** A content package as the kernel keeps it: its files in a folder. */
async function content(id: string, name: string, said: string) {
  const folder = join(root, id);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "character.json"), said);
  return {
    id,
    name,
    version: "0.0.1",
    publisher: "acme",
    description: `${name}, a test character`,
    license: "MIT",
    folder,
    card: { icon: icon(id.padEnd(64, "0")) },
  };
}

const offer = (id: string, name: string, index: string) => ({
  index,
  id,
  name,
  description: `${name}, offered`,
  publisher: "acme",
  version: "0.0.1",
  installed: null as string | null,
  card: { license: "CC0-1.0", icon: icon(id.padEnd(64, "1")) },
});

/**
 * A kernel that speaks to the extension as the real one does, over JSON-RPC lines: content,
 * values, the workspace's actors and events, kept here.
 */
async function fakeKernel() {
  const installed = [
    await content("acme.dune", "Dune", json()),
    await content("acme.broken", "Broken", json(2)),
  ];
  const offers = [
    { ...offer("acme.dune", "Dune", "file:///one.json"), installed: "0.0.1" },
    offer("acme.gyro", "Gyro", "file:///one.json"),
    offer("acme.gyro", "Gyro", "file:///two.json"),
  ];
  const values = new Map<string, unknown>();
  const published: unknown[] = [];
  const installs: unknown[] = [];
  const answer = async (method: string, params: any): Promise<unknown> => {
    switch (method) {
      case "content.list":
        return { content: installed };
      case "content.offers":
        return {
          offers,
          errors: [
            { index: "https://example.test/x.json", error: "No answer" },
          ],
        };
      case "content.install": {
        installs.push(params);
        const offered = offers.find((o) => o.id === params.id)!;
        // One that does not say who drew it.
        installed.push(await content(offered.id, offered.name, json(1, "")));
        for (const o of offers) if (o.id === params.id) o.installed = o.version;
        return { id: params.id, version: "0.0.1" };
      }
      case "values.get":
        return { value: values.get(params.key) ?? null };
      case "values.set":
        if (params.value === null) values.delete(params.key);
        else values.set(params.key, params.value);
        return {};
      case "values.list":
        return {
          keys: [...values.keys()].filter((key) =>
            key.startsWith(params.prefix),
          ),
        };
      case "workspace.actors":
        return {
          name: "Northwind",
          actors: [
            { id: "olive", name: "Olive", kind: "person" },
            { id: "aspen", name: "aspen", kind: "agent" },
            { id: "birch", name: "birch", kind: "agent" },
          ],
        };
      case "events.publish":
        published.push(params);
        return {};
      default:
        throw new Error(`The kernel does not offer \`${method}\``);
    }
  };
  let push!: (line: string) => void;
  let close!: () => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (line) =>
        controller.enqueue(new TextEncoder().encode(`${line}\n`));
      close = () => controller.close();
    },
  });
  const waiting = new Map<string, (message: any) => void>();
  const write = (line: string) => {
    const message = JSON.parse(line);
    if (message.method === undefined) {
      waiting.get(String(message.id))?.(message);
      return;
    }
    if (message.id === undefined) return;
    answer(message.method, message.params).then(
      (result) =>
        push(JSON.stringify({ jsonrpc: "2.0", id: message.id, result })),
      (error: Error) =>
        push(
          JSON.stringify({
            jsonrpc: "2.0",
            id: message.id,
            error: { message: error.message },
          }),
        ),
    );
  };
  const served = serve(characters, input, write);
  let next = 0;
  const ask = (method: string, params: unknown) =>
    new Promise<any>((resolve) => {
      const id = `k${++next}`;
      waiting.set(id, resolve);
      push(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  const started = await ask("initialize", {
    extension: { id: "zerolux.characters", version: "0.0.1" },
    settings: {},
    folder: root,
    storage: root,
  });
  const run = async (action: string, given: Record<string, unknown> = {}) => {
    const said = await ask("action.run", {
      action,
      input: given,
      caller: { actor_id: "olive", session_id: null, by: null },
    });
    if (said.error) throw new Error(said.error.message);
    return said.result;
  };
  return {
    started,
    run,
    values,
    published,
    installs,
    end: async () => {
      close();
      await served;
    },
  };
}

test("the library is the characters installed, as their files say, and those offered", async () => {
  const kernel = await fakeKernel();
  try {
    const actions = kernel.started.result.contributes.actions.map(
      (a: any) => a.name,
    );
    expect(actions).toEqual(["library", "offers", "choose", "remove"]);
    // A package whose character.json is not a character's is left out.
    const library = await kernel.run("library");
    expect(library.agents).toEqual({});
    expect(library.characters).toEqual([
      {
        id: "acme.dune",
        name: "Dune",
        description: "Dune, a test character",
        publisher: "acme",
        version: "0.0.1",
        license: "MIT",
        preview: icon("acme.dune".padEnd(64, "0")),
        installed: true,
        author: "designer-a",
        kind: "meerkat",
        style: "soft vector, fur",
        gait: "walk",
        states: ["idle", "working"],
      },
    ]);
    // Offered and not installed, once however many indexes offer it, with the index's errors.
    const offered = await kernel.run("offers");
    expect(
      offered.characters.map((c: any) => [
        c.id,
        c.index,
        c.installed,
        c.license,
      ]),
    ).toEqual([["acme.gyro", "file:///one.json", false, "CC0-1.0"]]);
    expect(offered.characters[0].preview.url).toBe(
      `/api/extensions/assets/${"acme.gyro".padEnd(64, "1")}`,
    );
    expect(offered.errors).toHaveLength(1);
  } finally {
    await kernel.end();
  }
});

test("an agent is given a character, installed first when only offered, and loses it", async () => {
  const kernel = await fakeKernel();
  try {
    expect(
      await kernel.run("choose", { actor_id: "aspen", character: "acme.dune" }),
    ).toEqual({
      actor_id: "aspen",
      character: "acme.dune",
    });
    expect(kernel.installs).toEqual([]);
    // Given to another agent too, the first keeps it: a character is for as many as want it.
    await kernel.run("choose", { actor_id: "birch", character: "acme.dune" });
    expect((await kernel.run("library")).agents).toEqual({
      aspen: "acme.dune",
      birch: "acme.dune",
    });
    // One offered is installed from its index, then given.
    await kernel.run("choose", { actor_id: "aspen", character: "acme.gyro" });
    expect(kernel.installs).toEqual([
      { index: "file:///one.json", id: "acme.gyro" },
    ]);
    const library = await kernel.run("library");
    expect(library.agents).toEqual({ aspen: "acme.gyro", birch: "acme.dune" });
    expect(library.characters.map((c: any) => c.id)).toEqual([
      "acme.dune",
      "acme.gyro",
    ]);
    // Who drew it is said only when its package says so.
    expect(library.characters[1]).not.toHaveProperty("author");
    expect((await kernel.run("offers")).characters).toEqual([]);
    // Only agents have characters, and only characters there are.
    await expect(
      kernel.run("choose", { actor_id: "olive", character: "acme.dune" }),
    ).rejects.toThrow();
    await expect(
      kernel.run("choose", { actor_id: "aspen", character: "acme.none" }),
    ).rejects.toThrow();
    expect(kernel.values.get("agent/aspen")).toBe("acme.gyro");
    // Removed, the agent has none: its initials show again.
    await kernel.run("remove", { actor_id: "aspen" });
    expect((await kernel.run("library")).agents).toEqual({
      birch: "acme.dune",
    });
    // Every change is told, for the clients to read the library again.
    expect(kernel.published).toEqual([
      {
        name: "changed",
        payload: { actor_id: "aspen", character: "acme.dune" },
      },
      {
        name: "changed",
        payload: { actor_id: "birch", character: "acme.dune" },
      },
      {
        name: "changed",
        payload: { actor_id: "aspen", character: "acme.gyro" },
      },
      { name: "changed", payload: { actor_id: "aspen", character: null } },
    ]);
  } finally {
    await kernel.end();
  }
});
