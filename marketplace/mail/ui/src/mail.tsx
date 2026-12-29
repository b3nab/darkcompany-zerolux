import { useCallback, useEffect, useState } from "react";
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

type FolderRead = ReturnType<typeof useActionResult<{ folders: Folder[] }>>;

/** Split on a phone unmounts its list while the inbox is open. The inbox still
 * needs each account's counts and move destinations. */
function ReadFolders({
  account,
  onRead,
}: {
  account: string;
  onRead: (account: string, read: FolderRead) => void;
}) {
  const { data, error, loading, reload } = useActionResult<{
    folders: Folder[];
  }>("folders", { account });
  useEvent("changed", reload);
  useEvent("received", reload);
  useEffect(() => {
    onRead(account, { data, error, loading, reload });
  }, [account, data, error, loading, reload, onRead]);
  return null;
}

/** An account's folders and unread counts. Dropping messages on a folder moves them. */
function AccountFolders({
  account,
  place,
  onOpen,
  folders,
  menu,
  ask,
}: {
  account: Account;
  place: Place | undefined;
  onOpen: (place: Place) => void;
  folders: FolderRead | undefined;
  menu?: MenuEntry[];
  ask: (ask: AccountAsk) => void;
}) {
  const move = useAction("move");
  const drop = (target: Folder, keys: string[]) => {
    for (const [from, ids] of dropped(keys, account.id))
      if (from !== target.id)
        tap(
          move
            .run({ account: account.id, ids, folder: target.id, from })
            .then(folders?.reload),
        );
  };
  const placeOf = (each: Folder): Place => ({
    kind: "folder",
    account: account.id,
    folder: each.role === "inbox" ? "" : each.id,
  });
  const rows = ordered(folders?.data?.folders ?? []).map((each) => (
    <ListItem
      key={each.id}
      title={folderName(each)}
      leading={<Icon name={folderIcon(each)} tone="muted" />}
      accessory={count(each.unread)}
      selected={samePlace(place, placeOf(each))}
      onPress={() => onOpen(placeOf(each))}
      onDrop={(keys) => drop(each, keys)}
    />
  ));
  const error = folders?.error || move.error;
  return (
    <Stack gap={4}>
      {menu ? (
        <Section
          title={account.name}
          actions={<Menu label={`${account.name} actions`} items={menu} />}
        >
          {rows}
        </Section>
      ) : rows.length ? (
        <List plain>{rows}</List>
      ) : null}
      <AccountProblem account={account} ask={ask} />
      {error && !accountState(account) ? (
        <Text tone="danger" size="sm">
          {error}
        </Text>
      ) : null}
      {!folders || (folders.loading && !folders.data) ? (
        <Spinner size="sm" />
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
  const [reads, setReads] = useState<Record<string, FolderRead>>({});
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
  const folders = Object.fromEntries(
    mail.map(({ id }) => [id, reads[id]?.data?.folders ?? []]),
  );
  const unreadInboxes = Object.values(folders)
    .flat()
    .filter((each) => each.role === "inbox")
    .reduce((sum, each) => sum + (each.unread ?? 0), 0);
  const tell = useCallback((account: string, read: FolderRead) => {
    setReads((was) => ({ ...was, [account]: read }));
  }, []);

  const list = (
    <Stack gap={12}>
      {accounts.error ? <Text tone="danger">{accounts.error}</Text> : null}
      {several ? (
        <List plain>
          <ListItem
            title="All inboxes"
            leading={<Icon name="inbox" tone="muted" />}
            accessory={count(unreadInboxes)}
            selected={place?.kind === "inboxes"}
            onPress={() => open({ kind: "inboxes" })}
          />
        </List>
      ) : null}
      {mail.map((each) => (
        <AccountFolders
          key={each.id}
          account={each}
          place={place}
          onOpen={open}
          folders={reads[each.id]}
          ask={setAsking}
          menu={
            several
              ? [...accountMenu(each, setAsking), { divider: true }, add]
              : undefined
          }
        />
      ))}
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

  if (!accounts.data)
    return (
      <Page title="Mail">
        {accounts.error ? (
          <Text tone="danger">{accounts.error}</Text>
        ) : (
          <Spinner />
        )}
      </Page>
    );

  // No account used for mail yet: the person's own to turn on, and the providers.
  if (!place)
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
      {mail.map((each) => (
        <ReadFolders key={each.id} account={each.id} onRead={tell} />
      ))}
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
        }
        open={shown}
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
