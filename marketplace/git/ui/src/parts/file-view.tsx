import { useMemo } from "react";
import {
  Button,
  Check,
  Diff,
  IconButton,
  Menu,
  Spinner,
  Stack,
  Text,
  useAction,
  useActionResult,
  useWrite,
  useCompact,
} from "@zerolux/ui";
import type { MenuItem } from "@zerolux/ui";
import { Lines, useChanges, useFileMenu } from "./file-list";
import { included, joinParts, split } from "./model";
import type { Change } from "./model";
import { useAgain, useWork } from "./work";

/**
 * A changed file: whether it is in the next commit, its name, its lines, the files before and
 * after it; then its parts, each staged, unstaged or discarded where it is, with notes on its
 * lines for the session. A conflict offers either side instead, or marks it resolved.
 */
export function FileView({
  change,
  onStep,
}: {
  change: Change;
  /** Opens the file before or after it; none past either end. */
  onStep: { before?: () => void; after?: () => void };
}) {
  const { can, busy, run } = useWork();
  const { include } = useChanges();
  const menu = useFileMenu();
  const resolve = useAction("resolve").run;
  const { name, folder } = split(change.path);
  const inSheet = useCompact();
  return (
    <Stack gap={12}>
      <Stack direction="row" align="center" justify="between" gap={8}>
        <Stack direction="row" align="center" gap={8}>
          {can && !change.conflict ? (
            <Check
              value={included(change)}
              label={`Include ${change.path}`}
              disabled={busy}
              onChange={(into) => void include([change.path], into)}
            />
          ) : null}
          {!inSheet || folder || change.from ? (
            <Stack gap={0}>
              {!inSheet ? (
                <Text mono size="sm">
                  {name}
                </Text>
              ) : null}
              {folder || change.from ? (
                <Text size="sm" tone="muted">
                  {change.from ? `From ${change.from}` : folder}
                </Text>
              ) : null}
            </Stack>
          ) : null}
        </Stack>
        <Stack direction="row" align="center" gap={4}>
          <Lines added={change.added} removed={change.removed} />
          <IconButton
            icon="chevron-left"
            label="Previous file"
            disabled={!onStep.before}
            onPress={() => onStep.before?.()}
          />
          <IconButton
            icon="chevron-right"
            label="Next file"
            disabled={!onStep.after}
            onPress={() => onStep.after?.()}
          />
          <Menu label={`${change.path} actions`} items={menu(change)} />
        </Stack>
      </Stack>
      {change.conflict && can ? (
        <Stack direction="row" gap={8}>
          <Button
            title="Use ours"
            disabled={busy}
            onPress={() =>
              void run(() => resolve({ path: change.path, side: "ours" }))
            }
          />
          <Button
            title="Use theirs"
            disabled={busy}
            onPress={() =>
              void run(() => resolve({ path: change.path, side: "theirs" }))
            }
          />
          <Button
            title="Mark resolved"
            variant="ghost"
            disabled={busy}
            onPress={() => void include([change.path], true)}
          />
        </Stack>
      ) : null}
      {change.conflict ? (
        <ConflictDiff path={change.path} />
      ) : (
        <FileDiff change={change} />
      )}
    </Stack>
  );
}

/** A file's parts in the commit and out of it, as one diff in the file's order. */
function FileDiff({ change }: { change: Change }) {
  const { can, busy, run } = useWork();
  const write = useWrite();
  const { drop } = useChanges();
  const staged = useActionResult<{ diff: string }>("diff", {
    path: change.path,
    staged: true,
  });
  const unstaged = useActionResult<{ diff: string }>("diff", {
    path: change.path,
    staged: false,
  });
  useAgain(() => Promise.all([staged.reload(), unstaged.reload()]));
  const stagePart = useAction("stage_hunk").run;
  const unstagePart = useAction("unstage_hunk").run;
  const discardPart = useAction("discard_hunk").run;
  const joined = useMemo(
    () =>
      staged.data && unstaged.data
        ? joinParts(staged.data.diff, unstaged.data.diff)
        : undefined,
    [staged.data, unstaged.data],
  );
  const error = staged.error || unstaged.error;
  if (error) return <Text tone="danger">{error}</Text>;
  if (!joined) return <Spinner />;
  const parts = (index: number): MenuItem[] => {
    const side = joined.sides[index];
    if (!side) return [];
    const part = { path: change.path, hunk: side.hunk, header: side.header };
    return side.staged
      ? [
          {
            title: "Unstage",
            disabled: busy,
            onPress: () => void run(() => unstagePart(part)),
          },
        ]
      : [
          {
            title: "Stage",
            disabled: busy,
            onPress: () => void run(() => stagePart(part)),
          },
          {
            title: "Discard this part",
            icon: "undo-2",
            tone: "danger",
            disabled: busy,
            onPress: () =>
              void drop(
                [change.path],
                `a part of ${split(change.path).name}`,
                () => discardPart(part),
              ),
          },
        ];
  };
  return (
    <Diff
      patch={joined.patch}
      path={change.path}
      onNote={write}
      parts={can ? ({ index }) => parts(index) : undefined}
    />
  );
}

/** A file in conflict, as git shows both sides in it. */
function ConflictDiff({ path }: { path: string }) {
  const write = useWrite();
  const diff = useActionResult<{ diff: string }>("diff", { path });
  useAgain(diff.reload);
  if (diff.error) return <Text tone="danger">{diff.error}</Text>;
  if (!diff.data) return <Spinner />;
  return <Diff patch={diff.data.diff} path={path} onNote={write} />;
}
