import { useState } from "react";
import { Button, Input, Stack, Text, useAction, useDraft } from "@zerolux/ui";
import type { MenuEntry } from "@zerolux/ui";
import { asks, counted, operations } from "./model";
import type { Next, Reconcile } from "./model";
import { useAgent, useWork } from "./work";

/** A pull that joins branches gone apart says how. */
const joins: Record<Reconcile, string> = {
  merge: "Pull and merge",
  rebase: "Pull and rebase",
};

/**
 * The one thing to do next, always in the same place: commit, with the person's message, kept
 * until it is used; or finish what git is in the middle of, pull, publish, push, or open the
 * pull request. Its other ways in its menu; what went wrong right under it.
 */
export function Foot({
  next,
  onRequest,
}: {
  next: Next;
  /** Opens the form for the branch's pull request. */
  onRequest: () => void;
}) {
  const { busy } = useWork();
  const agent = useAgent();
  const commit = useAction("commit").run;
  const push = useAction("push").run;
  const pull = useAction("pull").run;
  const fetch = useAction("fetch").run;
  const go = useAction("continue").run;
  const [message, setMessage] = useDraft("message");
  const [failed, setFailed] = useState("");
  const [working, setWorking] = useState(false);
  // What the foot does fails under it, not over the view.
  const act = async (work: () => Promise<unknown>) => {
    setWorking(true);
    setFailed("");
    try {
      await work();
      return true;
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setWorking(false);
    }
  };
  const committed = (more: Record<string, unknown>, then?: () => unknown) =>
    void act(async () => {
      await commit({ message: message.trim(), ...more });
      setMessage("");
      await then?.();
    });
  const waiting = busy || working;
  const asking: MenuEntry[] = agent.ask
    ? [
        { divider: true },
        {
          title: `Ask ${agent.name} to commit`,
          icon: "message-circle",
          onPress: () => void act(() => agent.ask!(asks.commit)),
        },
      ]
    : [];
  let button;
  if (next.kind === "commit") {
    const all = next.all ? { all: true } : {};
    const empty = !message.trim();
    button = (
      <Button
        title={`Commit ${next.all ? "all " : ""}${counted(next.files, "file")}`}
        variant="primary"
        busy={working}
        disabled={waiting || empty}
        onPress={() => committed(all)}
        menu={[
          {
            title: "Commit and push",
            icon: "arrow-up",
            disabled: waiting || empty,
            onPress: () => committed(all, () => push()),
          },
          {
            title: "Amend last commit",
            icon: "pencil",
            disabled: waiting || empty,
            onPress: () => committed({ ...all, amend: true }),
          },
          ...asking,
        ]}
      />
    );
  } else if (next.kind === "continue")
    button = (
      <Button
        title={operations[next.operation].next}
        variant="primary"
        busy={working}
        disabled={waiting || next.left > 0}
        onPress={() => void act(() => go())}
      />
    );
  else if (next.kind === "pull")
    button = (
      <Button
        title={`${next.reconcile ? joins[next.reconcile] : "Pull"} ${counted(next.commits, "commit")}`}
        icon="arrow-down"
        variant="primary"
        busy={working}
        disabled={waiting}
        onPress={() => void act(() => pull())}
        menu={[
          {
            title: "Fetch",
            icon: "refresh-cw",
            onPress: () => void act(() => fetch()),
          },
        ]}
      />
    );
  else if (next.kind === "request")
    button = (
      <Button
        title="Open pull request"
        icon="git-pull-request"
        variant="primary"
        disabled={waiting}
        onPress={onRequest}
      />
    );
  else
    button = (
      <Button
        title={
          next.kind === "publish"
            ? "Publish branch"
            : `Push ${counted(next.commits, "commit")}`
        }
        icon="arrow-up"
        variant="primary"
        busy={working}
        disabled={waiting}
        onPress={() => void act(() => push())}
      />
    );
  return (
    <Stack gap={8}>
      {next.kind === "commit" ? (
        <Input
          placeholder="Commit message"
          multiline
          lines={2}
          value={message}
          onChange={setMessage}
        />
      ) : null}
      {button}
      {next.kind === "continue" && next.left ? (
        <Text size="sm" tone="muted">
          {`${counted(next.left, "conflict")} left`}
        </Text>
      ) : null}
      {failed ? (
        <Text size="sm" tone="danger">
          {failed}
        </Text>
      ) : null}
    </Stack>
  );
}
