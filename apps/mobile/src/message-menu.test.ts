import { expect, test } from "bun:test";
import { messageChoices } from "./message-menu";

test("a long press on the agent's words offers Listen, which reads them and stops them while they read", () => {
  const toggled: string[] = [];
  const copy = () => {};
  const listen = (reading: boolean) => ({
    reading,
    toggle: () => void toggled.push(reading ? "stop" : "read"),
  });
  // A native session's words: Listen and Copy, with no fork to offer.
  for (const reading of [false, true]) {
    const choices = messageChoices({ listen: listen(reading), copy });
    expect(choices.map((choice) => choice.run)).toHaveLength(2);
    choices[0]!.run();
    expect(choices[1]!.run).toBe(copy);
  }
  expect(toggled).toEqual(["read", "stop"]);
  // A session's: the fork first, then Listen, then Copy.
  const fork = () => {};
  const heard = listen(false);
  expect(
    messageChoices({ fork, listen: heard, copy }).map((choice) => choice.run),
  ).toEqual([fork, heard.toggle, copy]);
});

test("one's own words offer no Listen, and without a voice line the agent's offer none either", () => {
  const copy = () => {};
  const edit = () => {};
  const rewind = () => {};
  expect(
    messageChoices({ edit, rewind, copy }).map((choice) => choice.run),
  ).toEqual([edit, rewind, copy]);
  expect(messageChoices({ copy }).map((choice) => choice.run)).toEqual([copy]);
});

test("what extensions do with a message comes before Copy, in their order", () => {
  const copy = () => {};
  const task = { label: "task", run: () => {} };
  const save = { label: "save", run: () => {} };
  expect(
    messageChoices({ extensions: [task, save], copy }).map(
      (choice) => choice.run,
    ),
  ).toEqual([task.run, save.run, copy]);
});
