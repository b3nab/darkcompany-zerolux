import { expect, test } from "bun:test";
import { pageParams, pageRoute } from "./page";

test("a page's route carries what it is opened with, read back as it was given", () => {
  const opened = { location: "l1", path: "notes/plan & more.md" };
  const route = pageRoute("aspen.files", "files", opened);
  expect(route.params).toMatchObject({
    extension: "aspen.files",
    name: "files",
    space: "page",
  });
  expect(pageParams(route.params.params)).toEqual(opened);
  // Opened with nothing, the route says nothing more and the page reads none.
  expect(pageRoute("aspen.files", "files").params).not.toHaveProperty("params");
  expect(pageParams(undefined)).toBeUndefined();
});

test("a page reads only words, and nothing from what is not its params", () => {
  expect(pageParams('{"path":"a","deep":{"b":1},"n":2}')).toEqual({
    path: "a",
  });
  expect(pageParams("not json")).toBeUndefined();
  expect(pageParams('"words"')).toBeUndefined();
});
