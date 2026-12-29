import { expect, mock, test } from "bun:test";
import { act, useEffect } from "react";
import { testWindow } from "./test-window";

testWindow();
const { createRoot } = await import("react-dom/client");
const listeners = new Set<() => boolean>();
const platform = { OS: "android" };
let focused = true;
mock.module("../../mobile/node_modules/react-native", () => ({
  Platform: platform,
  BackHandler: {
    addEventListener(event: string, handler: () => boolean) {
      expect(event).toBe("hardwareBackPress");
      listeners.add(handler);
      return { remove: () => listeners.delete(handler) };
    },
  },
}));
mock.module("../../mobile/node_modules/expo-router", () => ({
  useFocusEffect(run: () => (() => void) | undefined) {
    useEffect(() => (focused ? run() : undefined), [run, focused]);
  },
}));
const { useBack } = await import("../../mobile/src/back");

test("Back handles only the top active control on the focused Android screen", async () => {
  const root = createRoot(document.createElement("div"));
  const events: number[] = [];
  function Controls({ query, open }: { query: number; open: boolean }) {
    useBack(!!query, () => events.push(query));
    useBack(open, () => events.push(0));
    return null;
  }
  const draw = (query: number, open: boolean) =>
    act(async () => root.render(<Controls query={query} open={open} />));
  const back = () => [...listeners].reverse().some((run) => run());
  try {
    await draw(1, false);
    await draw(1, true);
    await draw(2, true);
    expect(back()).toBe(true);
    await draw(2, false);
    expect(back()).toBe(true);
    expect(events).toEqual([0, 2]);
    await draw(0, false);
    expect(back()).toBe(false);
    focused = false;
    await draw(1, true);
    expect(back()).toBe(false);
    focused = true;
    platform.OS = "ios";
    await draw(1, true);
    expect(back()).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
  expect(listeners.size).toBe(0);
});
