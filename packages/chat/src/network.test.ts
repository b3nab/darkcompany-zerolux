import { expect, test } from "bun:test";
import { networkAddress } from "./network";
import type { HostNetwork } from "./network";

const network = (patch: Partial<HostNetwork> = {}): HostNetwork => ({
  access: true,
  interfaces: [{ name: "en0", addresses: ["192.0.2.10", "fd00::10"] }],
  name: "aspen.local",
  port: 4310,
  public_origin: null,
  public_livekit_url: null,
  changeable: true,
  ...patch,
});

test("another device reaches the kernel at its public address, else its name, else its first address", () => {
  expect(
    networkAddress(
      network({ public_origin: "https://workspace.example.test" }),
    ),
  ).toBe("https://workspace.example.test");
  expect(networkAddress(network())).toBe("http://aspen.local:4310");
  expect(networkAddress(network({ name: null }))).toBe(
    "http://192.0.2.10:4310",
  );
  // An IPv6 address goes in brackets, as an address on the web takes it.
  expect(
    networkAddress(
      network({
        name: null,
        interfaces: [{ name: "en0", addresses: ["fd00::10"] }],
      }),
    ),
  ).toBe("http://[fd00::10]:4310");
});

test("with the access off the kernel is reached only at a public address", () => {
  expect(networkAddress(network({ access: false }))).toBeUndefined();
  expect(
    networkAddress(
      network({
        access: false,
        public_origin: "https://workspace.example.test",
      }),
    ),
  ).toBe("https://workspace.example.test");
  // On, with no interface on a network of its own: nothing to reach it at.
  expect(
    networkAddress(network({ name: null, interfaces: [] })),
  ).toBeUndefined();
});
