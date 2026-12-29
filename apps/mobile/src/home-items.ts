import { homeWith } from "@zerolux/chat";
import type { HomeItem, HomeSize } from "@zerolux/chat";

/** The sizes a phone has room for: half the width, or all of it with few or many rows. */
export type PhoneSize = "s" | "m" | "l";
export const homeSizes: Record<PhoneSize, string> = {
  s: "Small",
  m: "Medium",
  l: "Large",
};
/** A widget as it is drawn here. */
export type ShownItem = HomeItem & { size: PhoneSize };
/** The home one starts with. */
export const firstHome: HomeItem[] = [
  { id: "you", kind: "you", size: "l" },
  { id: "working", kind: "working", size: "m" },
  { id: "team", kind: "team", size: "s" },
  { id: "calendar", kind: "calendar", size: "s" },
  { id: "today", kind: "today", size: "m" },
  { id: "tasks", kind: "tasks", size: "m" },
  { id: "mail", kind: "mail", size: "m" },
  { id: "plans", kind: "plans", size: "m" },
];
/** What stands on its person's home, in their order, the same as on their computer. */
export const myHome = homeWith(firstHome);

/** How a size is drawn here, among those a widget has: a tall one is long, a wide one is not. */
export const sizeHere = (size: HomeSize, sizes: PhoneSize[]): PhoneSize => {
  const near = size === "t" ? "l" : size === "w" ? "m" : size;
  return sizes.includes(near) ? near : (sizes.at(-1) ?? "m");
};
