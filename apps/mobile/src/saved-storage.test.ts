import { expect, test } from "bun:test";
import { savedStorage } from "./saved-storage";

test("choices are read from the saved file once and written whole on each change", async () => {
  let reads = 0;
  const written: Record<string, string>[] = [];
  const storage = savedStorage(
    async () => {
      reads++;
      return { a: "off" };
    },
    (all) => written.push({ ...all }),
  );
  expect(await storage.getItem("a")).toBe("off");
  expect(await storage.getItem("b")).toBeNull();
  await storage.setItem("b", "everything");
  expect(reads).toBe(1);
  expect(written).toEqual([{ a: "off", b: "everything" }]);
});
