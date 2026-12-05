import { useEffect, useRef, useState } from "react";
import {
  Button,
  Card,
  Diff,
  Empty,
  Icon,
  IconButton,
  Input,
  List,
  ListItem,
  Section,
  Sheet,
  Spinner,
  Stack,
  Switch,
  Text,
  useAction,
  useActionResult,
  useCompact,
  useEvent,
  useOpen,
  useRevision,
  useWrite,
} from "@zerolux/ui";
import {
  checkMark,
  checksLine,
  checksOf,
  counted,
  isStaged,
  isUnstaged,
  letterTone,
  requestLine,
  shownLetter,
  sideOf,
  split,
  standing,
} from "./parts/model";
import type { Change, PullRequest, Status } from "./parts/model";

/** How often a pull request is read again while its checks run. */
const CHECKS_MS = 30_000;

/** Runs something the person asked for; true once it is done. */
type Perform = (work: () => Promise<unknown>) => Promise<boolean>;

/** Reads again when the session beside the view has worked; not as the view first shows. */
function useAgain(reload: () => unknown) {
  const revision = useRevision();
  const read = useRef(reload);
  read.current = reload;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else void read.current();
  }, [revision]);
}

/** Git's letter for a change, colored as what it did. */
function Letter({ letter }: { letter: string }) {
  return (
    <Text mono size="sm" tone={letterTone(letter)}>
      {shownLetter(letter)}
    </Text>
  );
}

/**
 * Beside a session, what changed in its folder as git sees it: what is staged for the next
 * commit and what is not, each file's diff with notes on its lines for the session, the
 * commit, the push, and the branch's pull request with its checks. Someone who only follows
 * the session sees the changes, and changes nothing.
 */
export default function Changes() {
  const write = useWrite();
  const can = write !== undefined;
  const compact = useCompact();
  const status = useActionResult<Status>("status");
  useAgain(status.reload);
  // Changed from another window or device: read again here too.
  useEvent("changed", () => void status.reload());
  const stage = useAction("stage").run;
  const unstage = useAction("unstage").run;
  const discard = useAction("discard").run;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [open, setOpen] = useState<{ path: string; staged: boolean }>();
  const [discarding, setDiscarding] = useState<string[]>();
  const perform: Perform = async (work) => {
    setBusy(true);
    setFailed("");
    try {
      await work();
      return true;
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
      void status.reload();
    }
  };
  const changes = status.data?.changes ?? [];
  const staged = changes.filter(isStaged);
  const unstaged = changes.filter(isUnstaged);
  const shown = sideOf(changes, open);
  const error = failed || status.error;

  /** Stage, unstage or discard some changes, as their side allows. */
  const actions = (paths: string[], side: boolean, what: string) =>
    !can ? null : side ? (
      <IconButton
        icon="minus"
        label={`Unstage ${what}`}
        disabled={busy}
        onPress={() => void perform(() => unstage({ paths }))}
      />
    ) : (
      <Stack direction="row" gap={2}>
        <IconButton
          icon="undo-2"
          label={`Discard ${what}`}
          disabled={busy}
          onPress={() => setDiscarding(paths)}
        />
        <IconButton
          icon="plus"
          label={`Stage ${what}`}
          disabled={busy}
          onPress={() => void perform(() => stage({ paths }))}
        />
      </Stack>
    );

  const confirm = discarding ? (
    <Card>
      <Stack gap={8}>
        <Text size="sm">
          {`Discard the unstaged changes to ${
            discarding.length === 1
              ? discarding[0]
              : counted(discarding.length, "file")
          }? This cannot be undone.`}
        </Text>
        <Stack direction="row" gap={8}>
          <Button
            title="Discard"
            variant="danger"
            disabled={busy}
            onPress={() =>
              void perform(() => discard({ paths: discarding })).then(
                (done) => done && setDiscarding(undefined),
              )
            }
          />
          <Button
            title="Keep them"
            variant="secondary"
            onPress={() => setDiscarding(undefined)}
          />
        </Stack>
      </Stack>
    </Card>
  ) : null;

  /** One change's diff, with what can be done to it above. */
  const file = shown ? (
    <Stack gap={12}>
      <Stack direction="row" gap={8} align="center">
        {compact ? null : (
          <IconButton
            icon="arrow-left"
            label="All changes"
            onPress={() => setOpen(undefined)}
          />
        )}
        <Letter
          letter={shown.staged ? shown.change.staged : shown.change.unstaged}
        />
        <Text mono size="sm">
          {shown.change.path}
        </Text>
        {actions([shown.change.path], shown.staged, shown.change.path)}
      </Stack>
      {confirm}
      {failed ? <Text tone="danger">{failed}</Text> : null}
      {shown.change.from ? (
        <Text mono size="sm" tone="muted">
          {`Renamed from ${shown.change.from}`}
        </Text>
      ) : null}
      <FileDiff
        key={`${shown.change.path}\n${shown.staged}`}
        path={shown.change.path}
        staged={shown.staged}
        onNote={write}
      />
    </Stack>
  ) : null;

  // Where there is room for one thing at a time, an opened file takes the view's place.
  if (file && !compact) return file;

  const list = (title: string, side: boolean, all: Change[]) =>
    all.length ? (
      <Section
        title={`${title} · ${all.length}`}
        actions={
          !can ? null : side ? (
            <Button
              title="Unstage all"
              variant="ghost"
              disabled={busy}
              onPress={() =>
                void perform(() =>
                  unstage({ paths: all.map((change) => change.path) }),
                )
              }
            />
          ) : (
            <Stack direction="row" gap={4}>
              <Button
                title="Discard all"
                variant="ghost"
                disabled={busy}
                onPress={() => setDiscarding(all.map((change) => change.path))}
              />
              <Button
                title="Stage all"
                variant="ghost"
                disabled={busy}
                onPress={() =>
                  void perform(() =>
                    stage({ paths: all.map((change) => change.path) }),
                  )
                }
              />
            </Stack>
          )
        }
      >
        <List>
          {all.map((change) => {
            const { name, folder } = split(change.path);
            return (
              <ListItem
                key={change.path}
                title={name}
                subtitle={folder || undefined}
                leading={
                  <Letter letter={side ? change.staged : change.unstaged} />
                }
                accessory={actions([change.path], side, change.path)}
                onPress={() => setOpen({ path: change.path, staged: side })}
              />
            );
          })}
        </List>
      </Section>
    ) : null;

  return (
    <Stack gap={16}>
      <Stack direction="row" gap={8} align="center">
        <Icon name="git-branch" size={14} tone="muted" />
        <Text mono size="sm" tone="muted">
          {status.data
            ? (status.data.branch ?? "Detached HEAD")
            : status.error
              ? ""
              : "…"}
        </Text>
        <IconButton
          icon="refresh-cw"
          label="Read again"
          onPress={() => void status.reload()}
        />
      </Stack>
      {error ? <Text tone="danger">{error}</Text> : null}
      {!status.data ? (
        status.error ? null : (
          <Spinner />
        )
      ) : (
        <>
          <Branch
            status={status.data}
            can={can}
            busy={busy}
            perform={perform}
          />
          <Request
            pushed={!!status.data.upstream}
            can={can}
            busy={busy}
            perform={perform}
          />
          {file ? null : confirm}
          {can && staged.length ? (
            <Commit count={staged.length} busy={busy} perform={perform} />
          ) : null}
          {list("Staged", true, staged)}
          {list("Changes", false, unstaged)}
          {changes.length ? null : <Empty>No changes</Empty>}
        </>
      )}
      <Sheet
        open={!!file}
        fill
        title={shown ? split(shown.change.path).name : undefined}
        onClose={() => setOpen(undefined)}
      >
        {file}
      </Sheet>
    </Stack>
  );
}

/** A file's diff as it is now, read again as the session works. */
function FileDiff({
  path,
  staged,
  onNote,
}: {
  path: string;
  staged: boolean;
  onNote?: (text: string) => Promise<void>;
}) {
  const diff = useActionResult<{ diff: string }>("diff", { path, staged });
  useAgain(diff.reload);
  if (diff.error) return <Text tone="danger">{diff.error}</Text>;
  if (!diff.data) return <Spinner />;
  return <Diff patch={diff.data.diff} path={path} onNote={onNote} />;
}

/** Where the branch stands against its upstream, and the push that brings it there. */
function Branch({
  status,
  can,
  busy,
  perform,
}: {
  status: Status;
  /** Pushing is for whoever may write to the session. */
  can: boolean;
  busy: boolean;
  perform: Perform;
}) {
  const push = useAction("push").run;
  if (!status.branch) return null;
  const publish = !status.upstream;
  return (
    <Stack direction="row" gap={8} align="center">
      <Text mono size="sm" tone="muted">
        {standing(status)}
      </Text>
      {can && (publish || status.ahead > 0) ? (
        <Button
          title={
            publish
              ? "Publish branch"
              : `Push ${counted(status.ahead, "commit")}`
          }
          variant="secondary"
          disabled={busy}
          onPress={() => void perform(() => push())}
        />
      ) : null}
    </Stack>
  );
}

/** A commit of what is staged, with its person's message. */
function Commit({
  count,
  busy,
  perform,
}: {
  count: number;
  busy: boolean;
  perform: Perform;
}) {
  const commit = useAction("commit").run;
  const [message, setMessage] = useState("");
  return (
    <Stack gap={8}>
      <Input
        label="Commit message"
        placeholder="Commit message"
        multiline
        value={message}
        onChange={setMessage}
      />
      <Button
        title={`Commit ${counted(count, "file")}`}
        variant="primary"
        disabled={busy || !message.trim()}
        onPress={() =>
          void perform(() => commit({ message })).then(
            (done) => done && setMessage(""),
          )
        }
      />
    </Stack>
  );
}

/** The branch's pull request with its checks, through GitHub's `gh`; or the form that opens one. */
function Request({
  pushed,
  can,
  busy,
  perform,
}: {
  pushed: boolean;
  /** Opening one is for whoever may write to the session. */
  can: boolean;
  busy: boolean;
  perform: Perform;
}) {
  const read = useActionResult<{ pull_request: PullRequest | null }>(
    "pull_request",
  );
  useAgain(read.reload);
  const create = useAction("open_pull_request").run;
  const open = useOpen();
  const [draft, setDraft] = useState<{
    title: string;
    body: string;
    draft: boolean;
  }>();
  const request = read.data?.pull_request;
  const checks = request ? checksOf(request) : [];
  const running =
    request?.state === "OPEN" &&
    checks.some((check) => check.state === "pending");
  const again = useRef(read.reload);
  again.current = read.reload;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void again.current(), CHECKS_MS);
    return () => clearInterval(timer);
  }, [running]);
  if (read.error)
    return (
      <Text size="sm" tone="muted">
        {`Pull request: ${read.error}`}
      </Text>
    );
  if (request === undefined) return null;
  if (request)
    return (
      <Card
        title={`#${request.number} ${request.title}`}
        onPress={() => void open(request.url)}
      >
        <Stack gap={8}>
          <Text mono size="sm" tone="muted">
            {requestLine(request)}
          </Text>
          {checks.length ? (
            <>
              <Text size="sm" tone="muted">
                {`Checks: ${checksLine(checks)}`}
              </Text>
              <List>
                {checks
                  .filter((check) => check.state !== "passed")
                  .map((check, index) => (
                    <ListItem
                      key={`${check.name}-${index}`}
                      title={check.name}
                      leading={
                        <Icon
                          name={checkMark[check.state].icon}
                          size={14}
                          tone={checkMark[check.state].tone}
                        />
                      }
                      onPress={
                        check.url ? () => void open(check.url!) : undefined
                      }
                    />
                  ))}
              </List>
            </>
          ) : null}
        </Stack>
      </Card>
    );
  if (!pushed || !can) return null;
  if (!draft)
    return (
      <Button
        title="Open a pull request"
        variant="secondary"
        onPress={() => setDraft({ title: "", body: "", draft: false })}
      />
    );
  return (
    <Card title="New pull request">
      <Stack gap={8}>
        <Input
          label="Title"
          placeholder="Title"
          autoFocus
          value={draft.title}
          onChange={(title) => setDraft({ ...draft, title })}
        />
        <Input
          label="Description"
          placeholder="Description"
          multiline
          value={draft.body}
          onChange={(body) => setDraft({ ...draft, body })}
        />
        <Switch
          label="Draft"
          value={draft.draft}
          onChange={(value) => setDraft({ ...draft, draft: value })}
        />
        <Stack direction="row" gap={8}>
          <Button
            title="Open"
            variant="primary"
            disabled={busy || !draft.title.trim()}
            onPress={() =>
              void perform(async () => {
                await create(draft);
                await read.reload();
              }).then((done) => done && setDraft(undefined))
            }
          />
          <Button
            title="Cancel"
            variant="secondary"
            onPress={() => setDraft(undefined)}
          />
        </Stack>
      </Stack>
    </Card>
  );
}
