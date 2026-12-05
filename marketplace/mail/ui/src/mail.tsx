import { useState } from "react";
import {
  Empty,
  Icon,
  IconButton,
  List,
  ListItem,
  Menu,
  Page,
  Section,
  Spinner,
  Split,
  Stack,
  Text,
  useAction,
  useActionResult,
  useEvent,
} from "@zerolux/ui";
import {
  AccountProblem,
  AccountSheet,
  Welcome,
  accountMenu,
  type AccountAsk,
} from "./parts/accounts";
import { Composer, type Writing } from "./parts/composer";
import { Mailbox, type MailTab } from "./parts/mailbox";
import {
  accountState,
  blankDraft,
  folderIcon,
  folderName,
  ordered,
  tap,
} from "./parts/model";
import type { Account, Draft, Folder, Summary } from "./parts/model";

/** Messages dropped on a folder, by what each carried: its account, its folder, its id. */
function dropped(keys: string[], account: string) {
  const from = new Map<string, string[]>();
  for (const key of keys) {
    const [owner, folder, ...id] = key.split("\n");
    if (owner !== account || folder === undefined || !id.length) continue;
    from.set(folder, [...(from.get(folder) ?? []), id.join("\n")]);
  }
  return from;
}

/** An account at the side: its menu, what keeps it from working, its folders with counts. */
function AccountFolders({
  account,
  folder,
  onOpen,
  ask,
  compose,
}: {
  account: Account;
  /** The folder open in it by id, `""` for its inbox; none when another is open. */
  folder: string | undefined;
  onOpen: (folder: string) => void;
  ask: (ask: AccountAsk) => void;
  compose: () => void;
}) {
  const folders = useActionResult<{ folders: Folder[] }>("folders", {
    account: account.id,
  });
  const move = useAction("move");
  const reload = () => void folders.reload();
  useEvent("changed", reload);
  useEvent("received", reload);
  const open = (each: Folder) =>
    folder !== undefined &&
    (folder ? each.id === folder : each.role === "inbox");
  const drop = (target: Folder, keys: string[]) => {
    for (const [from, ids] of dropped(keys, account.id))
      if (from !== target.id)
        tap(
          move
            .run({ account: account.id, ids, folder: target.id, from })
            .then(reload),
        );
  };
  return (
    <Section
      title={account.name}
      actions={
        <Menu
          label={`${account.name} actions`}
          items={accountMenu(account, ask, compose)}
        />
      }
    >
      <AccountProblem account={account} ask={ask} />
      {(folders.error || move.error) && !accountState(account) ? (
        <Text tone="danger" size="sm">
          {folders.error || move.error}
        </Text>
      ) : null}
      {folders.loading && !folders.data ? (
        <Spinner size="sm" />
      ) : folders.data?.folders.length ? (
        <List>
          {ordered(folders.data.folders).map((each) => (
            <ListItem
              key={each.id}
              title={folderName(each)}
              leading={<Icon name={folderIcon(each)} tone="muted" />}
              accessory={
                each.unread ? (
                  <Text tone="muted" size="sm" mono>
                    {String(each.unread)}
                  </Text>
                ) : undefined
              }
              selected={open(each)}
              onPress={() => onOpen(each.role === "inbox" ? "" : each.id)}
              onDrop={(keys) => drop(each, keys)}
            />
          ))}
        </List>
      ) : null}
    </Section>
  );
}

/**
 * The workspace's mail as a screen of the app: the accounts and their folders at the side;
 * what needs a person, or a folder, in the middle; the message open in the reading pane, with
 * the answer under it; a composer for new messages, forwards and drafts.
 */
export default function Mail() {
  const accounts = useActionResult<{ accounts: Account[] }>("accounts", {});
  const needs = useActionResult<{ messages: Summary[] }>("needs_you", {});
  const reload = () => void accounts.reload();
  useEvent("changed", reload);
  const mail = (accounts.data?.accounts ?? []).filter((each) => each.mail);
  // The account and folder open, the first inbox until one is chosen.
  const [chosen, setChosen] = useState<{ account: string; folder: string }>();
  const [picked, setPicked] = useState<MailTab>();
  const [shown, setShown] = useState(true);
  const [asking, setAsking] = useState<AccountAsk>();
  const [writing, setWriting] = useState<Writing>();
  const [replies, setReplies] = useState<Record<string, Draft>>({});
  const account = mail.find((each) => each.id === chosen?.account) ?? mail[0];
  const folder = account && chosen?.account === account.id ? chosen.folder : "";
  // What needs a person first, while there is some, until a view is chosen.
  const tab = picked ?? (needs.data?.messages.length ? "needs" : "all");
  const open = (to: Account, folder = "") => {
    setChosen({ account: to.id, folder });
    setPicked("all");
    setShown(true);
  };
  const compose = (draft: Draft) => setWriting({ draft, files: [] });

  const list = (
    <Stack gap={12}>
      {accounts.error ? <Text tone="danger">{accounts.error}</Text> : null}
      {!accounts.data ? (
        accounts.error ? null : (
          <Spinner />
        )
      ) : (
        mail.map((each) => (
          <AccountFolders
            key={each.id}
            account={each}
            folder={
              each.id === account?.id && tab === "all" ? folder : undefined
            }
            onOpen={(to) => open(each, to)}
            ask={setAsking}
            compose={() => compose(blankDraft(each.id))}
          />
        ))
      )}
    </Stack>
  );
  const sheet = (
    <AccountSheet
      ask={asking}
      close={() => setAsking(undefined)}
      done={reload}
      onAsk={setAsking}
    />
  );

  // No account used for mail yet: the person's own to turn on, and the providers.
  if (accounts.data && !mail.length)
    return (
      <>
        <Page title="Mail">
          <Welcome
            icon="mail"
            unused={(accounts.data.accounts ?? []).filter(
              (each) => each.mine && !each.mail,
            )}
            unusedLabel="Not used for mail"
            ask={setAsking}
          />
        </Page>
        {sheet}
      </>
    );

  return (
    <>
      <Split
        label="Mail"
        actions={
          <IconButton
            icon="plus"
            label="Add account"
            onPress={() => setAsking({ kind: "add" })}
          />
        }
        list={list}
        detail={
          account ? (
            <Mailbox
              key={`${account.id}\n${folder}`}
              account={account}
              accounts={mail}
              folder={folder || undefined}
              tab={tab}
              onTab={setPicked}
              needs={{
                messages: needs.data?.messages,
                error: needs.error,
                loading: needs.loading && !needs.data,
                reload: () => void needs.reload(),
              }}
              compose={compose}
              replies={replies}
              setReply={(key, draft) =>
                setReplies((was) => ({ ...was, [key]: draft }))
              }
              composing={writing !== undefined || asking !== undefined}
            />
          ) : (
            <Empty>No account open</Empty>
          )
        }
        open={shown && Boolean(account)}
        onBack={() => setShown(false)}
      />
      <Composer
        writing={writing}
        accounts={mail}
        onClose={() => setWriting(undefined)}
        onRestore={setWriting}
      />
      {sheet}
    </>
  );
}
