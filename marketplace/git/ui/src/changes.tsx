import { useState } from "react";
import {
  Button,
  Heading,
  Empty,
  Item,
  List,
  Sheet,
  Split,
  Stack,
  Tabs,
  Text,
  useAction,
  useActionResult,
  useCompact,
  useDraft,
  useSpace,
  useWrite,
} from "@zerolux/ui";
import { FileList, PutAside } from "./parts/file-list";
import { FileView } from "./parts/file-view";
import { Foot } from "./parts/foot";
import { CommitView, HistoryList, useHistory } from "./parts/history";
import {
  ago,
  asks,
  counted,
  nextStep,
  operations,
  split,
  stepFile,
} from "./parts/model";
import type { Status } from "./parts/model";
import { Request, RequestForm, useRequest } from "./parts/request";
import { StatusBar } from "./parts/status-bar";
import {
  Work,
  readPut,
  useAgain,
  useAgent,
  useRun,
  useWork,
} from "./parts/work";
import type { Put } from "./parts/work";

/**
 * Beside a session, its repository as git sees it: the branch and how it stands against its
 * remote; the changes as one list, each file in the next commit or not, wholly or in part, its
 * diff with notes on its lines for the session; the one thing to do next at the foot; the
 * history; the branch's pull request with its checks. Where there is room the list and what is
 * open in it show side by side; elsewhere one at a time. Someone who only follows the session
 * sees it all, and changes nothing.
 */
export default function Changes() {
  const can = useWrite() !== undefined;
  const compact = useCompact();
  // Named as its piece, which the panel it shows in already says: the way back says it too.
  const { title } = useSpace();
  const status = useActionResult<Status>("status");
  useAgain(status.reload);
  const request = useRequest();
  const history = useHistory();
  const [busy, setBusy] = useState(false);
  const run = useRun(setBusy, () => void status.reload());
  const [tab, setTab] = useState("changes");
  const [file, setFile] = useState<string>();
  const [commit, setCommit] = useState<string>();
  const [asking, setAsking] = useState(false);
  // The last commit's message being edited, kept as the commit's own is.
  const [reword, setReword] = useDraft("reword");
  const [rewording, setRewording] = useState(reword !== "");
  // What was last discarded, offered back until it is let go, while it can still be had: at
  // the top of the file open, where the person is, else of the list.
  const [aside, setAside] = useDraft("discarded");
  const discarded = (put?: Put) => setAside(put ? JSON.stringify(put) : "");
  const now = status.data;
  const put = readPut(aside);
  const shownPut =
    put && now?.repo && now.discarded.some((one) => one.id === put.id)
      ? put
      : undefined;
  const changes = now?.repo ? now.changes : [];
  const commits = history.data?.commits ?? [];
  // Its message alone, while it is not pushed.
  const last = commits[0];
  const edit =
    can && last && !last.pushed
      ? () => {
          if (!reword) setReword(last.message);
          setRewording(true);
          setTab("changes");
        }
      : undefined;
  // What is open, while it is still there.
  const opened = changes.find((change) => change.path === file);
  const openedCommit = commits.find((one) => one.oid === commit);
  // Conflicts first, as the list shows them.
  const order = [
    ...changes.filter((change) => change.conflict),
    ...changes.filter((change) => !change.conflict),
  ].map((change) => change.path);
  const next =
    now?.repo && can
      ? nextStep(
          now,
          request.data && {
            open: !!request.data.pull_request,
            gh: request.data.gh,
          },
        )
      : undefined;

  // Beside the list, what is open in it, or the first of it where there is room for both.
  const shownFile =
    opened ??
    (compact ? undefined : changes.find((change) => change.path === order[0]));
  const near = (by: -1 | 1) => {
    const to = shownFile && stepFile(order, shownFile.path, by);
    return to ? () => setFile(to) : undefined;
  };
  const putAside = shownPut && can ? <PutAside put={shownPut} /> : null;
  const fileView = shownFile ? (
    <Stack gap={12}>
      {opened ? putAside : null}
      <FileView
        key={shownFile.path}
        change={shownFile}
        onStep={{ before: near(-1), after: near(1) }}
      />
    </Stack>
  ) : null;
  const shownCommit = openedCommit ?? (compact ? undefined : commits[0]);
  const commitView = shownCommit ? (
    <CommitView key={shownCommit.oid} commit={shownCommit} />
  ) : null;

  const body = !now ? (
    status.error ? (
      <Text tone="danger">{status.error}</Text>
    ) : (
      <List plain>
        <Item title="" loading />
        <Item title="" loading />
        <Item title="" loading />
      </List>
    )
  ) : !now.repo ? (
    <Empty icon="folder-x">Not a Git repository</Empty>
  ) : tab === "history" ? (
    <HistoryList
      history={history}
      open={shownCommit?.oid}
      onOpen={setCommit}
      onEdit={edit}
    />
  ) : (
    <>
      {now.operation ? <Operation status={now} /> : null}
      <Request read={request} />
      {opened ? null : putAside}
      {changes.length ? (
        <FileList changes={changes} open={shownFile?.path} onOpen={setFile} />
      ) : (
        <Empty icon="circle-check">
          {commits[0]
            ? `No changes · ${commits[0].short} · ${ago(commits[0].at)} · ${commits[0].author}`
            : "No changes"}
        </Empty>
      )}
    </>
  );

  return (
    <Work.Provider value={{ run, busy, can, discarded }}>
      <Split
        label={title}
        list={
          <>
            {now?.repo ? <StatusBar status={now} /> : null}
            {now?.repo ? (
              <Tabs
                items={[
                  {
                    value: "changes",
                    label: "Changes",
                    count: changes.length || undefined,
                  },
                  { value: "history", label: "History" },
                ]}
                value={tab}
                onChange={setTab}
              />
            ) : null}
            {status.error && now ? (
              <Text size="sm" tone="danger">
                {status.error}
              </Text>
            ) : null}
            {body}
          </>
        }
        footer={
          (next || rewording) && can && tab === "changes" ? (
            <Foot
              next={next}
              onRequest={() => setAsking(true)}
              onEdit={next?.kind === "commit" ? undefined : edit}
              reword={
                rewording
                  ? {
                      message: reword,
                      set: setReword,
                      close: () => {
                        setReword("");
                        setRewording(false);
                      },
                    }
                  : undefined
              }
            />
          ) : undefined
        }
        detail={
          compact
            ? null
            : tab === "history"
              ? (commitView ?? <Empty icon="history">No commits</Empty>)
              : (fileView ?? <Empty icon="circle-check">No changes</Empty>)
        }
        // On a phone what is open comes up in a sheet instead.
        open={!compact && (tab === "history" ? !!openedCommit : !!opened)}
        onBack={() =>
          tab === "history" ? setCommit(undefined) : setFile(undefined)
        }
      />
      {compact ? (
        <Sheet
          open={tab === "history" ? !!openedCommit : !!opened}
          fill
          title={
            tab === "history"
              ? openedCommit?.short
              : opened && split(opened.path).name
          }
          onClose={() =>
            tab === "history" ? setCommit(undefined) : setFile(undefined)
          }
        >
          {tab === "history" ? commitView : fileView}
        </Sheet>
      ) : null}
      {now?.branch ? (
        <RequestForm
          open={asking}
          onClose={() => setAsking(false)}
          branch={now.branch}
          onOpened={() => {
            setAsking(false);
            void request.reload();
          }}
        />
      ) : null}
    </Work.Provider>
  );
}

/**
 * What git is in the middle of, as a merge: the conflicts left, the session's agent asked to
 * resolve them, or the way out.
 */
function Operation({ status }: { status: Status }) {
  const { run, busy, can } = useWork();
  const agent = useAgent();
  const abort = useAction("abort").run;
  const operation = status.operation!;
  const conflicts = status.changes.filter((change) => change.conflict);
  return (
    <Stack gap={6}>
      <Heading level={3}>{operations[operation].doing}</Heading>
      <Text size="sm" tone={conflicts.length ? "warning" : "muted"}>
        {conflicts.length
          ? counted(conflicts.length, "conflict")
          : "No conflicts left"}
      </Text>
      {can ? (
        <Stack direction="row" gap={8}>
          {agent.ask && conflicts.length ? (
            <Button
              title={`Ask ${agent.name} to resolve`}
              icon="message-circle"
              disabled={busy}
              onPress={() =>
                void run(() =>
                  agent.ask!(
                    asks.resolve(
                      operation,
                      conflicts.map((change) => change.path),
                    ),
                  ),
                )
              }
            />
          ) : null}
          <Button
            title={operations[operation].abort}
            variant="ghost"
            disabled={busy}
            onPress={() => void run(() => abort())}
          />
        </Stack>
      ) : null}
    </Stack>
  );
}
