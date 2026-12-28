import { preference } from "./saved";

/** How much room a widget takes on a phone: half the width, or all of it with few or many rows. */
export type HomeSize = "s" | "m" | "l";
export const homeSizes: Record<HomeSize, string> = {
  s: "Small",
  m: "Medium",
  l: "Large",
};
/** A widget one has put on the home. */
export interface HomeItem {
  id: string;
  kind: string;
  size: HomeSize;
  /** The session or chat it follows. */
  of?: string;
  /** What one wrote in it. */
  text?: string;
}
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
/** What stands on this phone's home, in its order. */
export const homeItems = preference<HomeItem[]>(
  "home-items",
  firstHome,
  (value): value is HomeItem[] =>
    Array.isArray(value) &&
    value.every(
      (one) =>
        typeof one?.id === "string" &&
        typeof one.kind === "string" &&
        one.size in homeSizes,
    ),
);
export const changeOnHome = (item: HomeItem) =>
  homeItems.set(
    homeItems.current().map((one) => (one.id === item.id ? item : one)),
  );
export const takeFromHome = (id: string) =>
  homeItems.set(homeItems.current().filter((one) => one.id !== id));
export function moveOnHome(from: number, to: number) {
  const list = [...homeItems.current()];
  if (to < 0 || to >= list.length || from === to) return;
  list.splice(to, 0, ...list.splice(from, 1));
  homeItems.set(list);
}
export function putOnHome(kind: string, of?: string, size: HomeSize = "m") {
  if (of && homeItems.current().some((one) => one.of === of)) return;
  homeItems.set([
    ...homeItems.current(),
    {
      id: `${kind}-${Date.now().toString(36)}`,
      kind,
      size,
      ...(of && { of }),
    },
  ]);
}
