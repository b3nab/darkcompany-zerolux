import { useState } from "react";
import {
  Button,
  Icon,
  Input,
  List,
  ListItem,
  Popover,
  Spinner,
  Stack,
  Text,
  useAction,
  useActionResult,
  useDraft,
} from "@zerolux/ui";
import type { Branches as Read } from "./model";
import { useAgain, useWork } from "./work";

/**
 * The repository's branches, found by name: the one checked out, the others to switch to,
 * those only on the remote, and a new one made from here.
 */
export function Branches({
  open,
  onClose,
  anchor,
}: {
  open: boolean;
  onClose: () => void;
  /** What they open from, to show beside it. */
  anchor: string;
}) {
  return (
    <Popover open={open} onClose={onClose} anchor={anchor} title="Branches">
      {open ? <Chooser done={onClose} /> : null}
    </Popover>
  );
}

function Chooser({ done }: { done: () => void }) {
  const { run, busy, can } = useWork();
  const read = useActionResult<Read>("branches");
  useAgain(read.reload);
  const switchTo = useAction("switch_branch").run;
  const create = useAction("create_branch").run;
  const [find, setFind] = useState("");
  const [name, setName] = useDraft("branch");
  const found = (branch: string) =>
    branch.toLowerCase().includes(find.trim().toLowerCase());
  const local = read.data?.local ?? [];
  // A remote's branch with no local one of its name: switching to it makes one.
  const remote = (read.data?.remote ?? [])
    .map((branch) => ({ branch, name: branch.slice(branch.indexOf("/") + 1) }))
    .filter(
      (one) =>
        one.name !== "HEAD" && !local.some((mine) => mine.name === one.name),
    );
  const go = (branch: string) =>
    void run(() => switchTo({ name: branch })).then((ok) => ok && done());
  return (
    <Stack gap={8}>
      <Input
        placeholder="Find a branch"
        value={find}
        onChange={setFind}
        autoFocus
      />
      {read.error ? <Text tone="danger">{read.error}</Text> : null}
      {!read.data && !read.error ? <Spinner size="sm" /> : null}
      {local.some((one) => found(one.name)) ? (
        <List plain>
          {local
            .filter((one) => found(one.name))
            .map((one) => {
              const current = one.name === read.data?.current;
              const away = [
                one.ahead ? `↑${one.ahead}` : "",
                one.behind ? `↓${one.behind}` : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <ListItem
                  key={one.name}
                  title={one.name}
                  subtitle={one.upstream ? undefined : "Not published"}
                  selected={current}
                  leading={
                    <Icon
                      name={current ? "check" : "git-branch"}
                      size={14}
                      tone={current ? "default" : "muted"}
                    />
                  }
                  accessory={
                    away ? (
                      <Text mono size="sm" tone="muted">
                        {away}
                      </Text>
                    ) : undefined
                  }
                  onPress={
                    can && !current && !busy ? () => go(one.name) : undefined
                  }
                />
              );
            })}
        </List>
      ) : null}
      {remote.some((one) => found(one.branch)) ? (
        <List plain title="Remote">
          {remote
            .filter((one) => found(one.branch))
            .map((one) => (
              <ListItem
                key={one.branch}
                title={one.branch}
                leading={<Icon name="cloud" size={14} tone="muted" />}
                onPress={can && !busy ? () => go(one.name) : undefined}
              />
            ))}
        </List>
      ) : null}
      {can ? (
        <Stack direction="row" gap={8} align="end">
          <Input
            placeholder="New branch"
            value={name}
            onChange={setName}
            onSubmit={() => name.trim() && void make()}
          />
          <Button
            title="Create"
            icon="plus"
            disabled={busy || !name.trim()}
            onPress={() => void make()}
          />
        </Stack>
      ) : null}
    </Stack>
  );

  async function make() {
    if (await run(() => create({ name: name.trim() }))) {
      setName("");
      done();
    }
  }
}
