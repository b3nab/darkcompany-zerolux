import { preference } from "./saved";

/** The Console rows whose started sessions show under them; this phone keeps them. */
export const openStarted = preference<string[]>(
  "console-open",
  [],
  (value): value is string[] =>
    Array.isArray(value) && value.every((key) => typeof key === "string"),
);
