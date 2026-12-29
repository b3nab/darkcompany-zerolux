// A command that starts a second process and waits for it: for testing that a person's
// command is ended with all it started. Writes the second one's process ID to the file named.
const second = Bun.spawn(
  [process.execPath, "-e", "setInterval(() => {}, 1000)"],
  { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
);
await Bun.write(process.argv[2]!, String(second.pid));
await second.exited;

export {};
