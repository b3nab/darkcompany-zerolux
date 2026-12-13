import { expect, test } from "bun:test";
import type { Invitation } from "@zerolux/chat";
import { signInHeading } from "./sign-in";

const host = "192.0.2.10:4310";
const state = {
  offline: false,
  loading: false,
  joining: false,
  signup: false,
};
/** How many times the screen says the address: in its title, under it, or in its line. */
const said = (
  title: string,
  more: Partial<Parameters<typeof signInHeading>[0]>,
) => {
  const { address, line } = signInHeading({ title, host, ...state, ...more });
  return [title, address, line].filter((text) => text?.includes(host)).length;
};

test("the sign-in says its kernel's address once, whatever it shows", () => {
  const invitation = {
    invited_by: "maple",
    workspace: "General",
  } as Invitation;
  for (const title of ["MacBook-Pro", host])
    for (const more of [
      {},
      { offline: true },
      { loading: true },
      { signup: true },
      { joining: true },
      { joining: true, invitation },
      { inviteError: "Expired" },
    ])
      expect(said(title, more)).toBe(1);
  // A kernel named by its computer has its address under the name.
  expect(signInHeading({ title: "MacBook-Pro", host, ...state }).address).toBe(
    host,
  );
  expect(
    signInHeading({ title: host, host, ...state }).address,
  ).toBeUndefined();
});
