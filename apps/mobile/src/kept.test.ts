import { expect, test } from "bun:test";
import { followed, kernelAddresses, movedTo, reachedAt } from "./kept";

const FROM = "http://192.0.2.10:4310";
const TO = "http://aspen.local:4310";
const OTHER = "https://birch.example.test";

test("a kernel at another address takes its workspaces, their names and the open one with it", () => {
  const kept = {
    kernels: [
      { kernel: FROM, id: "k1", multi: true, name: TO },
      { kernel: OTHER, id: "k2", multi: false },
    ],
    workspaces: [
      { kernel: FROM, id: "w1", name: "General", base: `${FROM}/w/w1` },
      {
        kernel: FROM,
        id: "w2",
        name: "Cedar",
        alias: "Mine",
        base: `${FROM}/w/w2`,
      },
      // An older kernel's one workspace is at the kernel's own address.
      { kernel: OTHER, id: "w3", name: "Birch", base: OTHER },
    ],
    current: { kernel: FROM, id: "w2" },
  };
  const moved = movedTo(kept, FROM, TO);
  expect(moved.kernels).toEqual([
    { kernel: TO, id: "k1", multi: true, name: TO },
    { kernel: OTHER, id: "k2", multi: false },
  ]);
  expect(moved.workspaces).toEqual([
    { kernel: TO, id: "w1", name: "General", base: `${TO}/w/w1` },
    { kernel: TO, id: "w2", name: "Cedar", alias: "Mine", base: `${TO}/w/w2` },
    { kernel: OTHER, id: "w3", name: "Birch", base: OTHER },
  ]);
  expect(moved.current).toEqual({ kernel: TO, id: "w2" });
});

test("a kernel kept at the new address before gives way, and one not open leaves the open one alone", () => {
  const kept = {
    kernels: [
      { kernel: FROM, id: "k1", multi: false },
      { kernel: TO, id: "k1", multi: false },
      { kernel: OTHER, id: "k2", multi: false },
    ],
    workspaces: [
      { kernel: FROM, id: "w1", name: "General", base: FROM },
      { kernel: TO, id: "w1", name: "", base: TO },
      { kernel: OTHER, id: "w3", name: "Birch", base: OTHER },
    ],
    current: { kernel: OTHER, id: "w3" },
  };
  const moved = movedTo(kept, FROM, TO);
  expect(moved.kernels.map((k) => k.kernel)).toEqual([TO, OTHER]);
  expect(moved.workspaces).toEqual([
    { kernel: TO, id: "w1", name: "General", base: TO },
    { kernel: OTHER, id: "w3", name: "Birch", base: OTHER },
  ]);
  expect(moved.current).toEqual({ kernel: OTHER, id: "w3" });
});

const answering =
  (...there: string[]) =>
  async (address: string) =>
    there.includes(address);

test("a kernel whose address answers stays there, also while its computer's name answers", async () => {
  const kept = { kernel: FROM, name: TO };
  // At home both answer; away, through a VPN, only the address does.
  expect(await followed(kept, answering(FROM, TO))).toBeUndefined();
  expect(await followed(kept, answering(FROM))).toBeUndefined();
});

test("a kernel whose address stopped answering is found at its computer's name, if it answers there", async () => {
  const kept = { kernel: FROM, name: TO };
  expect(await followed(kept, answering(TO))).toBe(TO);
  expect(await followed(kept, answering())).toBeUndefined();
  // Kept at the name already, or with no name: nowhere else to look.
  expect(await followed({ kernel: TO, name: TO }, answering())).toBeUndefined();
  expect(await followed({ kernel: FROM }, answering())).toBeUndefined();
});

test("a kernel reached by its computer's name is kept at the first of the computer's addresses that answers", async () => {
  const addresses = kernelAddresses(
    ["fd00::7", "192.0.2.64", "192.0.2.10"],
    4310,
  );
  expect(addresses).toEqual([
    "http://192.0.2.64:4310",
    "http://192.0.2.10:4310",
    "http://[fd00::7]:4310",
  ]);
  // The first is on a network this phone is not on.
  expect(
    await reachedAt(addresses, answering(FROM, "http://[fd00::7]:4310")),
  ).toBe(FROM);
  expect(await reachedAt(addresses, answering())).toBeUndefined();
});
