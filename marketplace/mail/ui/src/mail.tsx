import { useEffect, useState } from "react";
import {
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
import type { MenuEntry } from "@zerolux/ui";
import {
  AccountProblem,
  AccountSheet,
  Welcome,
  accountMenu,
  type AccountAsk,
} from "./parts/accounts";
import { Composer, type Writing } from "./parts/composer";
import { Mailbox } from "./parts/mailbox";
import {
  accountState,
  blankDraft,
  firstPlace,
  folderIcon,
  folderName,
  ordered,
  samePlace,
  tap,
} from "./parts/model";
import type { Account, Draft, Folder, Place, Upload } from "./parts/model";

/** Messages dropped on a folder, by what each carried: its account, its folder, its ids. */
function dropped(keys: string[], account: string) {
  const from = new Map<string, string[]>();
  for (const key of keys) {
    const [owner, folder, ...id] = key.split("\n");
    if (owner !== account || folder === undefined || !id.length) continue;
    // A conversation carries its messages' ids, apart by tabs.
    const ids = id.join("\n").split("\t");
    from.set(folder, [...(from.get(folder) ?? []), ...ids]);
  }
  return from;
}

/** A count at a row's end, in figures that line up. */
const count = (value: number | null | undefined) =>
  value ? (
    <Text tone="muted" size="sm" mono>
      {String(value)}
    </Text>
  ) : undefined;

/**
 * An account's folders at the side, with their unread counts; a message dropped on one moves
 * there. They are told up for the mailbox.
 */
function AccountFolders({
  account,
  place,
  onOpen,
  onFolders,
  ask,
}: {
  account: Account;
  place: Place | undefined;
  onOpen: (place: Place) => void;
  onFolders: (account: string, folders: Folder[]) => void;
  ask: (ask: AccountAsk) => void;
}) {
  const folders = useActionResult<{ folders: Folder[] }>("folders", {
    account: account.id,
  });
  const move = useAction("move");
  const reload = () => void folders.reload();
  useEvent("changed", reload);
  useEvent("received", reload);
  useEffect(() => {
    if (folders.data) onFolders(account.id, folders.data.folders);
    // Told once per read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folders.data]);
  const drop = (target: Folder, keys: string[]) => {
    for (const [from, ids] of dropped(keys, account.id))
      if (from !== target.id)
        tap(
          move
            .run({ account: account.id, ids, folder: target.id, from })
            .then(reload),
        );
  };
  const placeOf = (each: Folder): Place => ({
    kind: "folder",
    account: account.id,
    folder: each.role === "inbox" ? "" : each.id,
  });
  return (
    <Stack gap={4}>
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
              accessory={count(each.unread)}
              selected={samePlace(place, placeOf(each))}
              onPress={() => onOpen(placeOf(each))}
              onDrop={(keys) => drop(each, keys)}
            />
          ))}
        </List>
      ) : null}
    </Stack>
  );
}

/**
 * The workspace's mail, with folders at the side and the open folder's messages in the
 * middle. A message opens over the list, with a composer for new messages, forwards and drafts.
 */
export default function Mail() {
  const accounts = useActionResult<{ accounts: Account[] }>("accounts", {});
  const reload = () => void accounts.reload();
  useEvent("changed", reload);
  const mail = (accounts.data?.accounts ?? []).filter((each) => each.mail);
  const [chosen, setChosen] = useState<Place>();
  const [shown, setShown] = useState(true);
  const [asking, setAsking] = useState<AccountAsk>();
  const [writing, setWriting] = useState<Writing>();
  const [replies, setReplies] = useState<Record<string, Draft>>({});
  const [folders, setFolders] = useState<Record<string, Folder[]>>({});
  const gone =
    chosen?.kind === "folder" &&
    !mail.some((each) => each.id === chosen.account);
  const place = (!gone && chosen) || firstPlace(mail);
  const open = (to: Place) => {
    setChosen(to);
    setShown(true);
  };
  const compose = (draft: Draft, files: Upload[] = []) =>
    setWriting({ draft, files });
  const write = () => {
    const account =
      place?.kind === "folder" ? place.account : (mail[0]?.id ?? "");
    compose(blankDraft(account));
  };
  const add: MenuEntry = {
    title: "Add account",
    icon: "plus",
    onPress: () => setAsking({ kind: "add" }),
  };
  const several = mail.length > 1;
  const unreadInboxes = Object.values(folders)
    .flat()
    .filter((each) => each.role === "inbox")
    .reduce((sum, each) => sum + (each.unread ?? 0), 0);
  const tell = (account: string, list: Folder[]) =>
    setFolders((was) => ({ ...was, [account]: list }));

  const list = (
    <Stack gap={12}>
      {accounts.error ? <Text tone="danger">{accounts.error}</Text> : null}
      {!accounts.data ? (
        accounts.error ? null : (
          <Spinner />
        )
      ) : (
        <>
          {several ? (
            <List>
              <ListItem
                title="All inboxes"
                leading={<Icon name="inbox" tone="muted" />}
                accessory={count(unreadInboxes)}
                selected={place?.kind === "inboxes"}
                onPress={() => open({ kind: "inboxes" })}
              />
            </List>
          ) : null}
          {mail.map((each) =>
            several ? (
              <Section
                key={each.id}
                title={each.name}
                actions={
                  <Menu
                    label={`${each.name} actions`}
                    items={[
                      ...accountMenu(each, setAsking),
                      { divider: true },
                      add,
                    ]}
                  />
                }
              >
                <AccountFolders
                  account={each}
                  place={place}
                  onOpen={open}
                  onFolders={tell}
                  ask={setAsking}
                />
              </Section>
            ) : (
              <AccountFolders
                key={each.id}
                account={each}
                place={place}
                onOpen={open}
                onFolders={tell}
                ask={setAsking}
              />
            ),
          )}
        </>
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

  const only = mail[0];
  return (
    <>
      <Split
        label="Mail"
        actions={
          <IconButton
            icon="square-pen"
            label="New message"
            shortcut="c"
            onPress={write}
          />
        }
        list={list}
        footer={
          only && !several ? (
            <Section
              title={only.address || only.name}
              actions={
                <Menu
                  label={`${only.name} actions`}
                  items={[
                    ...accountMenu(only, setAsking),
                    { divider: true },
                    add,
                  ]}
                />
              }
            />
          ) : several ? (
            <Section
              title="Accounts"
              actions={<Menu label="Accounts" items={[add]} />}
            />
          ) : undefined
        }
        detail={
          place ? (
            <Mailbox
              key={JSON.stringify(place)}
              place={place}
              accounts={mail}
              folders={folders}
              write={write}
              compose={compose}
              replies={replies}
              setReply={(key, draft) =>
                setReplies((was) => {
                  const next = { ...was };
                  if (draft) next[key] = draft;
                  else delete next[key];
                  return next;
                })
              }
              composing={writing !== undefined || asking !== undefined}
            />
          ) : (
            <Page title="Mail">
              <Spinner />
            </Page>
          )
        }
        open={shown && Boolean(place)}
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
