import { expect, test } from "bun:test";
import { folderName } from "@zerolux/chat";
import { folderSteps, pathParts } from "./paths";

test("file names and folders keep the separators of the session's computer", () => {
  for (const folder of [
    "C:\\Work\\aspen",
    "d:/Work/aspen",
    "/Work/aspen",
    "\\\\host\\share\\aspen",
  ]) {
    const separator = folder.includes("\\") ? "\\" : "/";
    const path = folder + separator + "note.md";
    expect(folderName(folder + separator)).toBe("aspen");
    const parts = pathParts(path);
    expect(parts.name).toBe("note.md");
    expect(parts.folder).toBe(folder);
    expect(parts.prefix + parts.name).toBe(path);
  }
  expect(pathParts("C:\\note.md").folder).toBe("C:\\");
  expect(pathParts("src\\aspen\\").name).toBe("aspen\\");
  expect(pathParts("note.md").folder).toBe("");
});

test("each folder step leads back to its full path on the disk or share", () => {
  expect(folderSteps("D:\\Design work\\aspen\\")).toEqual([
    { name: "D:\\", path: "D:\\" },
    { name: "Design work", path: "D:\\Design work" },
    { name: "aspen", path: "D:\\Design work\\aspen" },
  ]);
  expect(
    folderSteps("\\\\host\\share\\aspen").map((step) => step.path),
  ).toEqual(["\\\\host\\share\\", "\\\\host\\share\\aspen"]);
  expect(folderSteps("/usr/local").map((step) => step.path)).toEqual([
    "/",
    "/usr",
    "/usr/local",
  ]);
  expect(folderSteps("src/lib")).toEqual([
    { name: "src/lib", path: "src/lib" },
  ]);
});
