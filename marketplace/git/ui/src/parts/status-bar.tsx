import { useState } from "react";
import {
  Badge,
  Button,
  Menu,
  Stack,
  Text,
  useAction,
  useCopy,
} from "@zerolux/ui";
import { Branches } from "./branches";
import type { Status } from "./model";
import { useWork } from "./work";

/** The branch's chip, as the branches opened from it point at it. */
const BRANCH = "branch";

/**
 * Where the repository stands: the branch, which opens the branches; what it has to push and
 * to pull; what else can be done with it.
 */
export function StatusBar({ status }: { status: Status }) {
  const { run, can } = useWork();
  const copy = useCopy();
  const pull = useAction("pull").run;
  const fetch = useAction("fetch").run;
  const [choosing, setChoosing] = useState(false);
  const detached = !status.branch;
  const sync = detached
    ? ""
    : !status.upstream
      ? status.remote
        ? "Not published"
        : "No remote"
      : status.ahead === null || status.behind === null
        ? ""
        : `↑${status.ahead} ↓${status.behind}`;
  return (
    <Stack direction="row" justify="between" align="center" gap={8}>
      <Stack direction="row" align="center" gap={8}>
        <Button
          title={
            status.branch ?? `Detached at ${status.head?.slice(0, 7) ?? "HEAD"}`
          }
          icon={detached ? "triangle-alert" : "git-branch"}
          variant="secondary"
          anchor={BRANCH}
          onPress={() => setChoosing(true)}
        />
        {sync ? (
          <Text mono size="sm" tone="muted">
            {sync}
          </Text>
        ) : null}
      </Stack>
      {can ? (
        <Menu
          label="Repository actions"
          items={[
            {
              title: "Pull",
              icon: "arrow-down",
              disabled: !status.upstream,
              onPress: () => void run(() => pull()),
            },
            {
              title: "Fetch",
              icon: "refresh-cw",
              disabled: !status.remote,
              onPress: () => void run(() => fetch()),
            },
            { divider: true },
            ...(status.branch
              ? [
                  {
                    title: "Copy branch name",
                    icon: "copy",
                    onPress: () => void copy(status.branch!),
                  },
                ]
              : []),
            {
              title: "Branches",
              icon: "git-branch",
              onPress: () => setChoosing(true),
            },
          ]}
        />
      ) : (
        <Badge icon="lock">Read only</Badge>
      )}
      <Branches
        open={choosing}
        onClose={() => setChoosing(false)}
        anchor={BRANCH}
      />
    </Stack>
  );
}
