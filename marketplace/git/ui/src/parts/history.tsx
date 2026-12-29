import { useState } from "react";
import {
  Avatar,
  Button,
  Diff,
  Empty,
  Heading,
  Item,
  List,
  ListItem,
  Spinner,
  Stack,
  Text,
  useAction,
  useActionResult,
  useActors,
  useCopy,
  useToast,
  useWrite,
} from "@zerolux/ui";
import type { MenuEntry } from "@zerolux/ui";
import { Lines } from "./file-list";
import { ago, authorOf, bodyLines, letterTone, split } from "./model";
import type { Commit, CommitFile, History as Read } from "./model";
import { useAgain, useWork } from "./work";

/** How many commits a page of the history holds. */
const PAGE = 30;

/** The history's commits, read a page at a time. */
export function useHistory() {
  const [pages, setPages] = useState(1);
  const read = useActionResult<Read>("history", { limit: PAGE * pages });
  useAgain(read.reload);
  return { ...read, more: () => setPages((was) => was + 1) };
}

/** A commit's author, marked as the app marks the workspace's people and agents. */
function Author({ name }: { name: string }) {
  const actor = authorOf(name, useActors());
  return actor ? (
    <Avatar actorId={actor.id} size="sm" />
  ) : (
    <Avatar name={name} size="sm" />
  );
}

/**
 * The commits, those not pushed apart from those pushed; each with its author, its hash and
 * when. The last one not pushed can be undone, its changes back and staged; or have its
 * message edited.
 */
export function HistoryList({
  history,
  open,
  onOpen,
  onEdit,
}: {
  history: ReturnType<typeof useHistory>;
  open?: string;
  onOpen: (oid: string) => void;
  /** Opens the last commit's message to edit. */
  onEdit?: () => void;
}) {
  const { can, run } = useWork();
  const copy = useCopy();
  const toast = useToast();
  const undo = useAction("undo_commit").run;
  if (history.error) return <Text tone="danger">{history.error}</Text>;
  if (!history.data)
    return (
      <List plain>
        <Item title="" loading />
        <Item title="" loading />
      </List>
    );
  const { commits, more } = history.data;
  if (!commits.length)
    return <Empty icon="git-commit-horizontal">No commits</Empty>;
  const out = commits.filter((commit) => !commit.pushed);
  const pushed = commits.filter((commit) => commit.pushed);
  const row = (commit: Commit) => {
    // Only the newest, and only while it is not pushed.
    const undoable = can && commit === commits[0] && !commit.pushed;
    const undoIt = () =>
      void run(() => undo()).then(
        (done) => done && toast({ title: "Commit undone" }),
      );
    const menu: MenuEntry[] = [
      {
        title: "Copy hash",
        icon: "copy",
        onPress: () => void copy(commit.oid),
      },
      ...(undoable
        ? [
            { title: "Undo commit", icon: "undo-2", onPress: undoIt },
            ...(onEdit
              ? [{ title: "Edit message", icon: "pencil", onPress: onEdit }]
              : []),
          ]
        : []),
    ];
    return (
      <Item
        key={commit.oid}
        title={commit.subject}
        description={`${commit.short} · ${commit.author} · ${ago(commit.at)}`}
        leading={<Author name={commit.author} />}
        selected={commit.oid === open}
        onPress={() => onOpen(commit.oid)}
        menu={menu}
        actions={
          undoable
            ? [{ icon: "undo-2", label: "Undo", onPress: undoIt }]
            : undefined
        }
      />
    );
  };
  return (
    <>
      {out.length ? (
        <List plain title={`Not pushed · ${out.length}`}>
          {out.map(row)}
        </List>
      ) : null}
      {pushed.length ? (
        <List plain title="Pushed">
          {pushed.map(row)}
        </List>
      ) : null}
      {more ? (
        <Button title="Show more" variant="ghost" onPress={history.more} />
      ) : null}
    </>
  );
}

/**
 * A commit opened: its whole message, its body under its subject; author and when, its files,
 * and the diff of the one chosen.
 */
export function CommitView({ commit }: { commit: Commit }) {
  const write = useWrite();
  const read = useActionResult<{ files: CommitFile[] }>("commit_files", {
    oid: commit.oid,
  });
  const [chosen, setChosen] = useState<string>();
  const files = read.data?.files ?? [];
  const shown = files.find((file) => file.path === chosen) ?? files[0];
  const body = bodyLines(commit.message);
  return (
    <Stack gap={12}>
      <Heading level={3}>{commit.subject}</Heading>
      {body.length ? (
        <Stack gap={0}>
          {body.map((line, at) => (
            // Each line as git keeps it: a blank one keeps its height, an indent its width.
            <Text key={at}>
              {line.replace(/^\s+/, (indent) =>
                "\u00a0".repeat(indent.length),
              ) || "\u00a0"}
            </Text>
          ))}
        </Stack>
      ) : null}
      <Stack direction="row" align="center" gap={8}>
        <Author name={commit.author} />
        <Text size="sm" tone="muted">
          {`${commit.author} · ${ago(commit.at)} · ${commit.pushed ? "Pushed" : "Not pushed"}`}
        </Text>
      </Stack>
      <Text mono size="sm" tone="muted">
        {commit.oid}
      </Text>
      {read.error ? <Text tone="danger">{read.error}</Text> : null}
      {!read.data && !read.error ? <Spinner /> : null}
      {files.length ? (
        <List plain>
          {files.map((file) => {
            const { name, folder } = split(file.path);
            return (
              <ListItem
                key={file.path}
                title={name}
                subtitle={folder || undefined}
                selected={file === shown}
                leading={
                  <Text mono size="sm" tone={letterTone(file.letter)}>
                    {file.letter}
                  </Text>
                }
                accessory={<Lines added={file.added} removed={file.removed} />}
                onPress={() => setChosen(file.path)}
              />
            );
          })}
        </List>
      ) : null}
      {shown ? (
        <CommitDiff oid={commit.oid} path={shown.path} onNote={write} />
      ) : null}
    </Stack>
  );
}

function CommitDiff({
  oid,
  path,
  onNote,
}: {
  oid: string;
  path: string;
  onNote?: (text: string) => Promise<void>;
}) {
  const diff = useActionResult<{ diff: string }>("diff", { commit: oid, path });
  if (diff.error) return <Text tone="danger">{diff.error}</Text>;
  if (!diff.data) return <Spinner />;
  return <Diff patch={diff.data.diff} path={path} onNote={onNote} />;
}
