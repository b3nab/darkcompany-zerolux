import { authorColor } from "@zerolux/chat";

// Written whole, so the theme makes them.
const grounds: Record<string, string> = {
  "text-author-0": "bg-author-0",
  "text-author-1": "bg-author-1",
  "text-author-2": "bg-author-2",
  "text-author-3": "bg-author-3",
  "text-author-4": "bg-author-4",
  "text-author-5": "bg-author-5",
};
/** A name's own colour, as ink and as the ground under it. */
export const authorInk = (name: string) => authorColor(name);
export const authorGround = (name: string) => grounds[authorColor(name)]!;
