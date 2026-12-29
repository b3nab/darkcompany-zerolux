import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Icon,
  Input,
  List,
  ListItem,
  Sheet,
  Stack,
  Switch,
  Text,
  useAction,
  useActionResult,
  useDraft,
  useOpen,
} from "@zerolux/ui";
import {
  asks,
  checkCounts,
  checkMark,
  checksOf,
  counted,
  everyPage,
  requestDraft,
  requestNotes,
  requestState,
} from "./model";
import type { History, RequestRead } from "./model";
import { useAgain, useAgent, useWork } from "./work";

/** How often a pull request is read again while its checks run. */
const CHECKS_MS = 30_000;

/** The branch's pull request through GitHub's `gh`, read again while its checks run. */
export function useRequest() {
  const read = useActionResult<RequestRead>("pull_request");
  useAgain(read.reload);
  const request = read.data?.pull_request;
  const running =
    request?.state === "OPEN" &&
    checksOf(request).some((check) => check.state === "pending");
  const again = useRef(read.reload);
  again.current = read.reload;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void again.current(), CHECKS_MS);
    return () => clearInterval(timer);
  }, [running]);
  return read;
}

/**
 * The branch's pull request: its state, its branches, its review, its checks counted, those
 * not passed listed, and a failed one handed back to the session's agent. Without `gh` there,
 * a quiet line says so.
 */
export function Request({ read }: { read: ReturnType<typeof useRequest> }) {
  const open = useOpen();
  const agent = useAgent();
  const { run } = useWork();
  if (read.error)
    return (
      <Text size="sm" tone="muted">
        {read.error}
      </Text>
    );
  if (!read.data) return null;
  const { pull_request: request, gh } = read.data;
  if (gh !== "ok")
    return (
      <Stack direction="row" align="center" gap={8}>
        <Icon name="git-pull-request" size={14} tone="muted" />
        <Text size="sm" tone="muted">
          {gh === "missing"
            ? "GitHub CLI is not installed on this computer"
            : "GitHub CLI is signed out on this computer"}
        </Text>
      </Stack>
    );
  if (!request) return null;
  const checks = checksOf(request);
  const state = requestState(request);
  return (
    <Stack gap={6}>
      <List plain>
        <ListItem
          title={`#${request.number} ${request.title}`}
          onPress={() => void open(request.url)}
          leading={<Icon name="git-pull-request" size={16} />}
          accessory={<Icon name="external-link" size={14} tone="muted" />}
        />
      </List>
      <Stack direction="row" align="center" gap={6}>
        <Badge tone={state.tone}>{state.label}</Badge>
        <Text mono size="sm" tone="muted">
          {`${request.headRefName} → ${request.baseRefName}`}
        </Text>
        {requestNotes(request).map((note) => (
          <Badge key={note}>{note}</Badge>
        ))}
      </Stack>
      {checks.length ? (
        <Stack direction="row" gap={6}>
          {checkCounts(checks).map(({ state, count }) => (
            <Badge
              key={state}
              tone={checkMark[state].tone}
              icon={checkMark[state].icon}
            >
              {`${count} ${checkMark[state].word}`}
            </Badge>
          ))}
        </Stack>
      ) : null}
      {checks.some((check) => check.state !== "passed") ? (
        <List plain>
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
                accessory={
                  check.state === "failed" && agent.ask ? (
                    <Button
                      title={`Ask ${agent.name} to fix`}
                      variant="ghost"
                      onPress={() =>
                        void run(() => agent.ask!(asks.fix(check)))
                      }
                    />
                  ) : undefined
                }
                onPress={check.url ? () => void open(check.url!) : undefined}
              />
            ))}
        </List>
      ) : null}
    </Stack>
  );
}

/**
 * A new pull request for the branch, its title and description written from its own commits
 * and kept as they are changed, until it is opened.
 */
export function RequestForm({
  open,
  onClose,
  branch,
  onOpened,
}: {
  open: boolean;
  onClose: () => void;
  branch: string;
  onOpened: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="New pull request">
      {open ? (
        <Form branch={branch} onClose={onClose} onOpened={onOpened} />
      ) : null}
    </Sheet>
  );
}

function Form({
  branch,
  onClose,
  onOpened,
}: {
  branch: string;
  onClose: () => void;
  onOpened: () => void;
}) {
  const { run, busy } = useWork();
  const create = useAction("open_pull_request").run;
  // The branch's own commits, those the branch it goes into does not have: every page of them.
  const first = useActionResult<History>("history", { own: true });
  const more = useAction("history");
  const [own, setOwn] = useState<History>();
  useEffect(() => {
    if (!first.data) return;
    // Only the latest read shows: one started before it is dropped.
    let latest = true;
    void everyPage(
      first.data,
      (after) => more.run({ own: true, after }) as Promise<History>,
    ).then(
      (all) => latest && setOwn(all),
      // What went wrong is said under the branch.
      () => {},
    );
    return () => {
      latest = false;
    };
    // Only as the first page is read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first.data]);
  // As the first page says it: the others compare with the same.
  const base = first.data?.base;
  const failed = first.error || more.error;
  const [title, setTitle] = useDraft("request-title");
  const [body, setBody] = useDraft("request-body");
  const [draft, setDraft] = useDraft("request-draft");
  // Written from the commits once they are all read, when nothing is written yet.
  useEffect(() => {
    if (!own || title || body) return;
    const drafted = requestDraft(own.commits);
    setTitle(drafted.title);
    setBody(drafted.body);
    // Only as the commits are read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [own]);
  return (
    <>
      <Text mono size="sm" tone="muted">
        {own
          ? `${base ? `${branch} → ${base}` : branch} · ${counted(own.commits.length, "commit")}`
          : branch}
      </Text>
      {failed ? (
        <Text size="sm" tone="danger">
          {failed}
        </Text>
      ) : null}
      <Input placeholder="Title" value={title} onChange={setTitle} autoFocus />
      <Input
        placeholder="Description"
        multiline
        lines={5}
        value={body}
        onChange={setBody}
      />
      <Switch
        label="Draft"
        value={draft === "yes"}
        onChange={(value) => setDraft(value ? "yes" : "")}
      />
      <Stack direction="row" gap={8}>
        <Button
          title="Open pull request"
          variant="primary"
          disabled={busy || !title.trim()}
          onPress={() =>
            void run(() =>
              create({
                title: title.trim(),
                body,
                draft: draft === "yes",
                // Into the branch its commits were compared with, as said above.
                ...(base ? { base } : {}),
              }),
            ).then((done) => {
              if (!done) return;
              setTitle("");
              setBody("");
              setDraft("");
              onOpened();
            })
          }
        />
        <Button title="Cancel" variant="ghost" onPress={onClose} />
      </Stack>
    </>
  );
}
