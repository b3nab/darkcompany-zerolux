import { expect, test } from "bun:test";
import { kernelURL } from "./kernel-url.ts";

test("a kernel's address is its origin, on this computer or another, without credentials or deceptive paths", () => {
  expect(kernelURL("http://localhost:4310/")).toBe("http://127.0.0.1:4310");
  expect(kernelURL("http://[::1]:4310")).toBe("http://[::1]:4310");
  // A joined computer reaches its workspace's kernel where that one serves.
  expect(kernelURL("http://192.0.2.7:4310")).toBe("http://192.0.2.7:4310");
  expect(kernelURL("https://zerolux.example.test/")).toBe(
    "https://zerolux.example.test",
  );
  for (const url of [
    "ftp://127.0.0.1",
    "http://user:secret@localhost",
    "http://localhost/path",
    "http://localhost/w/a/b",
    "http://localhost/w/../api",
    "http://localhost?x=1",
    "http://localhost#x",
  ]) {
    expect(() => kernelURL(url)).toThrow();
  }
});

test("a workspace of the kernel keeps its address", () => {
  const id = "0f9b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  expect(kernelURL(`http://localhost:4310/w/${id}`)).toBe(
    `http://127.0.0.1:4310/w/${id}`,
  );
  expect(kernelURL(`http://127.0.0.1:4310/w/${id}/`)).toBe(
    `http://127.0.0.1:4310/w/${id}`,
  );
  expect(kernelURL(`https://zerolux.example.test/w/${id}`)).toBe(
    `https://zerolux.example.test/w/${id}`,
  );
});
