import { expect, test } from "bun:test";
import { characterOf } from "./characters";
import type { Character, CharacterLibrary } from "./characters";

const character = (id: string): Character => ({
  id,
  name: id,
  description: "",
  publisher: "acme",
  version: "0.0.1",
  license: "MIT",
  preview: null,
  installed: true,
});

test("an agent shows the character it was given while it is installed, and none otherwise", () => {
  const library: CharacterLibrary = {
    characters: [character("acme.dune"), character("acme.gyro")],
    agents: { aspen: "acme.dune", birch: "acme.gone" },
  };
  expect(characterOf(library, "aspen")?.id).toBe("acme.dune");
  // Its character no longer installed, or none given: its initials.
  expect(characterOf(library, "birch")).toBeUndefined();
  expect(characterOf(library, "cedar")).toBeUndefined();
  expect(characterOf(library, undefined)).toBeUndefined();
  // Before the library is read, or without Characters, nobody has one.
  expect(characterOf(undefined, "aspen")).toBeUndefined();
});
