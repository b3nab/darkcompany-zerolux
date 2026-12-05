import { expect, test } from "bun:test";
import { authOrigin } from "./config.ts";

test("an origin is the address its kernel is reached at, whichever it is, and nothing but an origin", () => {
  for (const origin of [
    "http://127.0.0.1:4310",
    "http://localhost:4310",
    "http://[::1]:4310",
    "http://192.168.1.10:4310",
    "http://10.0.0.2:4310",
    "http://172.16.0.2:4310",
    "http://172.31.255.254:4310",
    "http://169.254.1.2:4310",
    "http://[fd00::1]:4310",
    "http://[fe80::1]:4310",
    "http://100.101.102.103:4310",
    "http://studio.local:4310",
    "https://company.example",
    "http://company.example",
    "http://192.0.2.10:4310",
    "http://[2001:db8::1]:4310",
    "http://studio.tailnet.example:4310",
  ])
    expect(authOrigin(origin)).toBe(origin);
  for (const origin of [
    "ftp://company.example",
    "http://user:password@192.168.1.10:4310",
    "http://192.168.1.10:4310/path",
    "https://*.example.test",
  ])
    expect(() => authOrigin(origin)).toThrow();
});
