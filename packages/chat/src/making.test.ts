import { expect, test } from "bun:test";
import { folderIn, newExtensionId } from "./making";

test("an extension's id is made of who makes it and its name, whatever they are written in", () => {
  expect(newExtensionId("Bén A.", "Customers & Orders")).toBe(
    "ben-a.customers-orders",
  );
  expect(newExtensionId(undefined, "顧客")).toBe("me.extension");
});

test("a folder in another is written as its computer writes them", () => {
  expect(folderIn("/Users/ada", "extensions")).toBe("/Users/ada/extensions");
  expect(folderIn("C:\\Users\\ada", "extensions")).toBe(
    "C:\\Users\\ada\\extensions",
  );
  expect(folderIn("C:\\", "x")).toBe("C:\\x");
});

test("both halves of a generated id fit a manifest without changing the displayed name", () => {
  const part = "a".repeat(64);
  expect(newExtensionId("•" + part + "xx", "á".repeat(63) + " b")).toBe(
    part + "." + part.slice(1),
  );
  expect(folderIn("C:/Work\\", "draft")).toBe("C:/Work\\draft");
  expect(folderIn("\\\\host\\share", "draft")).toBe("\\\\host\\share\\draft");
});
