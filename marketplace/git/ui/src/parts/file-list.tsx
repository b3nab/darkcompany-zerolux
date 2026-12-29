import {
  Button,
  Check,
  Icon,
  IconButton,
  List,
  ListItem,
  Stack,
  Text,
  useAction,
  useCopy,
} from "@zerolux/ui";
import type { MenuEntry } from "@zerolux/ui";
import {
  allIncluded,
  committable,
  counted,
  discardedOf,
  inCommit,
  included,
  letterTone,
  shownLetter,
  split,
} from "./model";
import type { Change } from "./model";
import { useWork } from "./work";
import type { Put } from "./work";

/** Lines added and removed, in their colors; nothing where none were counted. */
export function Lines({
  added,
  removed,
}: {
  added: number | null;
  removed: number | null;
}) {
  if (!added && !removed) return null;
  return (
    <Stack direction="row" gap={4}>
      {added ? (
        <Text mono size="sm" tone="success">
          {`+${added}`}
        </Text>
      ) : null}
      {removed ? (
        <Text mono size="sm" tone="danger">
          {`−${removed}`}
        </Text>
      ) : null}
    </Stack>
  );
}

/** Stages, unstages and discards changes, noting what was discarded to have it back. */
export function useChanges() {
  const { run, discarded } = useWork();
  const stage = useAction("stage").run;
  const unstage = useAction("unstage").run;
  const discard = useAction("discard").run;
  /** Puts paths in the next commit, or takes them out. */
  const include = (paths: string[], into: boolean) =>
    run(() => (into ? stage({ paths }) : unstage({ paths })));
  /** Discards at once, with the way to have it back in the view. */
  const drop = (
    paths: string[],
    said: string,
    work = () => discard({ paths }),
  ) =>
    run(async () => {
      const put = discardedOf(await work());
      discarded(put && { id: put.id, said });
    });
  return { include, drop };
}

/**
 * What was last discarded, at the top of the list, with the way to have it back: there until
 * it is had back, let go, or a commit is made.
 */
export function PutAside({ put }: { put: Put }) {
  const { run, busy, discarded } = useWork();
  const undo = useAction("undo_discard").run;
  return (
    <Stack direction="row" align="center" justify="between" gap={8}>
      <Stack direction="row" align="center" gap={8}>
        <Icon name="undo-2" size={14} tone="muted" />
        <Text size="sm" tone="muted">{`Discarded ${put.said}`}</Text>
      </Stack>
      <Stack direction="row" align="center" gap={4}>
        <Button
          title="Undo"
          variant="ghost"
          disabled={busy}
          onPress={() =>
            void run(() => undo({ id: put.id })).then(
              (done) => done && discarded(),
            )
          }
        />
        <IconButton icon="x" label="Close" onPress={() => discarded()} />
      </Stack>
    </Stack>
  );
}

/** What can be done with a changed file, in its menu. */
export function useFileMenu() {
  const { can } = useWork();
  const copy = useCopy();
  const { drop } = useChanges();
  return (change: Change): MenuEntry[] => [
    { title: "Copy path", icon: "copy", onPress: () => void copy(change.path) },
    ...(can && !change.conflict
      ? [
          { divider: true } as const,
          {
            title: "Discard changes",
            icon: "undo-2",
            tone: "danger" as const,
            onPress: () => void drop([change.path], split(change.path).name),
          },
        ]
      : []),
  ];
}

/**
 * The changes as one list: conflicts first, then each file with its box (in the next commit,
 * wholly or in part), its letter, its folder and its lines; one box over them all.
 */
export function FileList({
  changes,
  open,
  onOpen,
}: {
  changes: Change[];
  /** The file open beside the list. */
  open?: string;
  onOpen: (path: string) => void;
}) {
  const { can, busy } = useWork();
  const { include } = useChanges();
  const menu = useFileMenu();
  const conflicts = changes.filter((change) => change.conflict);
  const rest = committable(changes);
  const sum = (key: "added" | "removed") =>
    rest.reduce((total, change) => total + (change[key] ?? 0), 0);
  const all = allIncluded(rest);
  return (
    <>
      {conflicts.length ? (
        <List plain title={`Conflicts · ${conflicts.length}`}>
          {conflicts.map((change) => {
            const { name, folder } = split(change.path);
            return (
              <ListItem
                key={change.path}
                title={name}
                subtitle={folder || undefined}
                selected={change.path === open}
                leading={
                  <Icon name="triangle-alert" size={14} tone="warning" />
                }
                menu={menu(change)}
                onPress={() => onOpen(change.path)}
              />
            );
          })}
        </List>
      ) : null}
      {rest.length ? (
        <>
          <Stack direction="row" align="center" justify="between" gap={8}>
            <Stack direction="row" align="center" gap={8}>
              {can ? (
                <Check
                  value={all}
                  label="Include all"
                  disabled={busy}
                  onChange={(into) =>
                    void include(
                      rest.map((change) => change.path),
                      into,
                    )
                  }
                />
              ) : null}
              <Text size="sm" tone="muted">
                {counted(rest.length, "file")}
              </Text>
              <Lines added={sum("added")} removed={sum("removed")} />
            </Stack>
            {can ? (
              <Text size="sm" tone="muted">
                {`${inCommit(rest)} in the commit`}
              </Text>
            ) : null}
          </Stack>
          <List plain>
            {rest.map((change) => {
              const { name, folder } = split(change.path);
              const letter = shownLetter(change);
              return (
                <ListItem
                  key={change.path}
                  title={name}
                  subtitle={folder || undefined}
                  selected={change.path === open}
                  leading={
                    <Stack direction="row" align="center" gap={8}>
                      {can ? (
                        <Check
                          value={included(change)}
                          label={`Include ${change.path}`}
                          disabled={busy}
                          onChange={(into) => void include([change.path], into)}
                        />
                      ) : null}
                      <Text mono size="sm" tone={letterTone(letter)}>
                        {letter}
                      </Text>
                    </Stack>
                  }
                  accessory={
                    <Lines added={change.added} removed={change.removed} />
                  }
                  menu={menu(change)}
                  onPress={() => onOpen(change.path)}
                />
              );
            })}
          </List>
        </>
      ) : null}
    </>
  );
}
