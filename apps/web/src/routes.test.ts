import { expect, test } from "bun:test";
import {
  pageAddress,
  pageOf,
  pageSection,
  pageSectionAt,
  settingsAt,
  teamAt,
} from "./routes";

test("older addresses lead to their current pages", () => {
  expect(settingsAt("/settings/profile")).toBe("/settings/profile");
  expect(settingsAt("/admin")).toBe("/settings/general");
  expect(settingsAt("/console/a")).toBeUndefined();
  expect(teamAt("/team")).toBe("/org");
  expect(teamAt("/team/hire")).toBe("/org/hire");
  expect(teamAt("/team/aspen")).toBe("/org?actor=aspen");
  expect(teamAt("/agents/aspen")).toBeUndefined();
  expect(teamAt("/org")).toBeUndefined();
});

test("an extension's page is addressed with what it opens on, and stays that page's tab whatever it opens on", () => {
  const plain = pageAddress("aspen.files", "files");
  const on = pageAddress("aspen.files", "files", {
    location: "place",
    path: "reports/q3 report.md",
  });
  expect(plain).not.toContain("?");
  const read = new URL(on, "https://fixture.example.test");
  expect(Object.fromEntries(read.searchParams)).toEqual({
    location: "place",
    path: "reports/q3 report.md",
  });
  // One page, so one tab, which takes the address it is opened with.
  expect(pageOf(on)).toBe(pageOf(plain));
  expect(pageSectionAt(pageOf(on))).toBe(pageSection("aspen.files", "files"));
});
