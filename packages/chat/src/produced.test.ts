import { afterEach, expect, test } from "bun:test";
import { setKernelFetch } from "./client";
import { producedGroups, producedPath, storedPlaces } from "./produced";
import type { ProducedFile } from "./produced";

afterEach(() => setKernelFetch());

const DAY = 86_400_000;
const now = Date.UTC(2026, 9, 23, 12);
const file = (
  path: string,
  patch: Partial<ProducedFile> = {},
): ProducedFile => ({
  path,
  change: "modified",
  at: now,
  session_id: "s-1",
  folder: "/work/project",
  ...patch,
});

test("a produced file reads from its session's folder when it is inside", () => {
  expect(producedPath(file("/work/project/src/a.ts"))).toBe("src/a.ts");
  expect(
    producedPath(file("/work/project/a.ts", { folder: "/work/project/" })),
  ).toBe("a.ts");
  // Outside the folder, or in one that only starts the same: whole.
  expect(producedPath(file("/tmp/notes.md"))).toBe("/tmp/notes.md");
  expect(producedPath(file("/work/project-old/a.ts"))).toBe(
    "/work/project-old/a.ts",
  );
  const folder = "D:\\Work\\aspen\\";
  expect(producedPath(file("d:/Work/aspen/src/a.ts", { folder }))).toBe(
    "src/a.ts",
  );
  const outside = "E:\\Work\\aspen\\src\\a.ts";
  expect(producedPath(file(outside, { folder }))).toBe(outside);
});

test("produced files are listed by day, the ones Storage holds apart", () => {
  const today = file("/work/project/a.ts");
  const alsoToday = file("/work/project/b.ts", { at: now - 1000 });
  const before = file("/work/project/c.ts", { at: now - 3 * DAY });
  const untimed = file("/work/project/d.ts", { at: null });
  const kept = file("/storage/mockups/shell.html");
  const groups = producedGroups(
    [today, untimed, alsoToday, kept, before],
    [
      {
        file: kept.path,
        location: "loc-1",
        name: "Mockups",
        path: "shell.html",
      },
    ],
    now,
  );
  expect(groups.days.map((group) => group.files)).toEqual([
    [today, alsoToday],
    [before],
    [untimed],
  ]);
  expect(groups.stored).toEqual([
    {
      file: kept,
      place: {
        file: kept.path,
        location: "loc-1",
        name: "Mockups",
        path: "shell.html",
      },
    },
  ]);
  // Without Storage, every file is in its day.
  expect(producedGroups([kept], [], now).days[0]!.files).toEqual([kept]);
});

test("Storage is asked where files sit through its own action", async () => {
  const base = "http://192.0.2.10:4310/w/ws-a";
  const calls: { path: string; body: unknown }[] = [];
  setKernelFetch(async (url, init) => {
    calls.push({
      path: url.slice(`${base}/api`.length),
      body: JSON.parse(String(init?.body)),
    });
    return Response.json({ result: { found: [] } });
  });
  expect(await storedPlaces(["/storage/a.md"], base)).toEqual([]);
  expect(calls).toEqual([
    {
      path: "/ext/zerolux.storage/where",
      body: { paths: ["/storage/a.md"] },
    },
  ]);
});
