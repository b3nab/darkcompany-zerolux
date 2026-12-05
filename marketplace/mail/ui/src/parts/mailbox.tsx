import { useEffect, useMemo, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  Empty,
  Icon,
  IconButton,
  Item,
  Kbd,
  List,
  Menu,
  Page,
  Spinner,
  Stack,
  Tabs,
  Text,
  useAction,
  useActionResult,
  useActors,
  useCompact,
  useEvent,
  useShortcuts,
  useToast,
} from "@zerolux/ui";
import type { MenuEntry } from "@zerolux/ui";
import { Reading, chip } from "./message";
import {
  answer,
  blankDraft,
  chipsOf,
  domainOf,
  folderIcon,
  folderName,
  groupOf,
  grouped,
  inlineReply,
  keyOf,
  names,
  ordered,
  sentLike,
  tap,
  when,
  who,
} from "./model";
import type { Account, Draft, Folder, Message, Summary } from "./model";

interface Messages {
  messages: Summary[];
  next: string | null;
  total: number | null;
}

/** What the mailbox shows: what waits for a person, or the open folder. */
export type MailTab = "needs" | "all";

/** A message wherever it is: its account, then its id. */
export const messageKey = (message: Summary) =>
  keyOf(message.account, message.id);

/** What a message carries when dragged: its account, its folder, its id. */
export const dragKey = (message: Summary) =>
  keyOf(message.account, message.folder, message.id);

/**
 * A folder's messages, a page at a time: what was loaded is read again whole, in one read
 * as long as all that is shown, when something changes.
 */
function useMessages(input: Record<string, unknown>) {
  const asked = JSON.stringify(input);
  // How many to read, and the pages loaded after them, for this folder and search only.
  const [kept, setKept] = useState<{ asked: string; limit: number }>();
  const [later, setLater] = useState<Messages & { asked: string }>();
  const limit = kept?.asked === asked ? kept.limit : undefined;
  const first = useActionResult<Messages>(
    "messages",
    limit ? { ...input, limit } : input,
  );
  const page = useAction("messages");
  // A new read holds what was loaded after the last one.
  useEffect(() => setLater(undefined), [first.data]);
  const more = later?.asked === asked ? later : undefined;
  const messages = [...(first.data?.messages ?? [])];
  for (const message of more?.messages ?? [])
    if (!messages.some((each) => each.id === message.id))
      messages.push(message);
  const next = more ? more.next : (first.data?.next ?? null);
  const loadMore = () =>
    next &&
    tap(
      page.run({ ...input, cursor: next }).then((result) => {
        const { messages: added, next: after } = result as Messages;
        setLater((was) => ({
          asked,
          next: after,
          total: was?.total ?? null,
          messages: [...(was?.asked === asked ? was.messages : []), ...added],
        }));
      }),
    );
  const reload = () => {
    if (more && messages.length !== limit)
      setKept({ asked, limit: messages.length });
    else void first.reload();
  };
  return {
    messages,
    next,
    total: first.data?.total ?? null,
    loading: first.loading && !first.data,
    error: first.error || page.error,
    busy: page.busy,
    loadMore,
    reload,
  };
}

/** Keys and what they do, as hints under the list on a computer. */
function Hints({ keys }: { keys: [string, string][] }) {
  return (
    <Stack direction="row" gap={6} align="center">
      {keys.map(([key, what]) => (
        <Stack key={key} direction="row" gap={4} align="center">
          {key.split(" ").map((each) => (
            <Kbd key={each} keys={each} />
          ))}
          <Text size="sm" tone="muted">
            {what}
          </Text>
        </Stack>
      ))}
    </Stack>
  );
}

/**
 * The mailbox as a page: what needs a person across the accounts, or a folder's messages,
 * grouped by day, searched, paged and acted on from their menus and keys; the one open in
 * the reading pane beside them, with the answer under it.
 */
export function Mailbox({
  account,
  accounts,
  folder: opened,
  tab,
  onTab,
  needs,
  compose,
  replies,
  setReply,
  composing,
}: {
  account: Account;
  accounts: Account[];
  /** The folder by id; the inbox when none. */
  folder: string | undefined;
  tab: MailTab;
  onTab: (tab: MailTab) => void;
  needs: {
    messages: Summary[] | undefined;
    error: string;
    loading: boolean;
    reload: () => void;
  };
  compose: (draft: Draft) => void;
  /** Answers being written, by message. */
  replies: Record<string, Draft>;
  setReply: (key: string, draft: Draft) => void;
  /** The composer is open over the page: its keys are the composer's. */
  composing: boolean;
}) {
  const toast = useToast();
  const compact = useCompact();
  const actors = useActors();
  const folders = useActionResult<{ folders: Folder[] }>("folders", {
    account: account.id,
  });
  const all = ordered(folders.data?.folders ?? []);
  const folder = all.find((each) =>
    opened ? each.id === opened : each.role === "inbox",
  );
  const [query, setQuery] = useState("");
  const [unread, setUnread] = useState(false);
  const [inspected, setInspected] = useState<string>();
  const [loaded, setLoaded] = useState<Message>();
  const [focus, setFocus] = useState(0);
  const asked = query.trim();
  const list = useMessages({
    account: account.id,
    ...(opened ? { folder: opened } : {}),
    ...(asked ? { query: asked } : {}),
    ...(unread ? { unread: true } : {}),
  });
  const reload = () => {
    list.reload();
    void folders.reload();
    needs.reload();
  };
  useEvent("changed", reload);
  useEvent("received", reload);
  const mark = useAction("mark");
  const move = useAction("move");
  const remove = useAction("delete");
  const done = (work: Promise<unknown>) => tap(work.then(reload));

  const waiting = useMemo(
    () =>
      [...(needs.messages ?? [])]
        .filter(
          (message) =>
            !asked ||
            `${message.from ? who(message.from) : ""} ${message.from?.email ?? ""} ${message.subject} ${message.preview}`
              .toLowerCase()
              .includes(asked.toLowerCase()),
        )
        .sort((a, b) => b.date - a.date),
    [needs.messages, asked],
  );
  const rows = tab === "needs" ? waiting : list.messages;
  const at = rows.findIndex((message) => messageKey(message) === inspected);
  const shown = rows[at];
  const accountOf = (message: Summary) =>
    accounts.find((each) => each.id === message.account) ?? account;
  const own = shown ? accountOf(shown).address : account.address;

  const open = (message: Summary | undefined) => {
    setInspected(message && messageKey(message));
    setLoaded(undefined);
    if (message?.unread)
      done(
        mark.run({ account: message.account, ids: [message.id], read: true }),
      );
  };
  const step = (by: number) => {
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + by))];
    if (next && next !== shown) open(next);
  };
  /** Gone from the list: the next one opens in its place. */
  const leave = (message: Summary) => {
    if (messageKey(message) !== inspected) return;
    const next = rows[at + 1] ?? rows[at - 1];
    open(next && next !== message ? next : undefined);
  };
  const archive = (message: Summary) => {
    leave(message);
    done(
      move
        .run({
          account: message.account,
          ids: [message.id],
          folder: "archive",
          from: message.folder,
        })
        .then(() => toast({ title: "Archived" })),
    );
  };
  const discard = (message: Summary) => {
    leave(message);
    done(remove.run({ account: message.account, ids: [message.id] }));
  };
  const markUnread = (message: Summary) => {
    if (messageKey(message) === inspected) setInspected(undefined);
    done(
      mark.run({ account: message.account, ids: [message.id], read: false }),
    );
  };
  const hasArchive = (message: Summary) =>
    message.account !== account.id ||
    all.some((each) => each.role === "archive");

  const actions = (message: Summary): MenuEntry[] => {
    const at = { account: message.account, ids: [message.id] };
    const targets =
      message.account === account.id
        ? all.filter((each) => each.id !== message.folder)
        : [];
    return [
      {
        title: message.unread ? "Mark as read" : "Mark as unread",
        icon: message.unread ? "mail-open" : "mail",
        shortcut: "U",
        onPress: () =>
          message.unread
            ? done(mark.run({ ...at, read: true }))
            : markUnread(message),
      },
      {
        title: message.flagged ? "Unflag" : "Flag",
        icon: message.flagged ? "star-off" : "star",
        onPress: () => done(mark.run({ ...at, flagged: !message.flagged })),
      },
      { divider: true },
      ...(targets.length
        ? [
            {
              title: "Move to",
              icon: "folder-input",
              items: targets.map((target) => ({
                title: folderName(target),
                icon: folderIcon(target),
                onPress: () => {
                  leave(message);
                  done(
                    move.run({
                      ...at,
                      folder: target.id,
                      from: message.folder,
                    }),
                  );
                },
              })),
            },
          ]
        : []),
      ...(hasArchive(message) && folder?.role !== "archive"
        ? [
            {
              title: "Archive",
              icon: "archive",
              shortcut: "E",
              onPress: () => archive(message),
            },
          ]
        : []),
      { divider: true },
      {
        title:
          folder?.role === "trash" && tab === "all"
            ? "Delete forever"
            : "Delete",
        icon: "trash-2",
        tone: "danger",
        onPress: () => discard(message),
      },
    ];
  };

  const write = () => compose(blankDraft(account.id));
  const replyAll = () =>
    shown &&
    loaded &&
    setReply(messageKey(shown), {
      ...inlineReply(loaded, "reply_all", own),
      text: replies[messageKey(shown)]?.text ?? "",
    });
  useShortcuts(
    {
      j: () => (shown ? step(1) : open(rows[0])),
      k: () => (shown ? step(-1) : open(rows[0])),
      e: () => shown && hasArchive(shown) && archive(shown),
      r: () => shown && setFocus((was) => was + 1),
      c: write,
      u: () => shown && markUnread(shown),
      escape: () => open(undefined),
    },
    !composing,
  );

  const recipients = tab === "all" && sentLike(folder);
  const nameOf = (id: string) => actors.find((actor) => actor.id === id)?.name;
  const now = new Date();
  const row = (message: Summary) => {
    const person = recipients ? message.to[0] : message.from;
    const chips = chipsOf(message, nameOf);
    const marks = [
      ...chips.map(chip),
      ...(message.draft && !message.agent
        ? [
            <Badge key="draft" tone="warning">
              Draft
            </Badge>,
          ]
        : []),
      ...(message.has_attachments
        ? [<Icon key="files" name="paperclip" size={12} tone="muted" />]
        : []),
      ...(message.flagged
        ? [<Icon key="flag" name="star" size={12} tone="warning" />]
        : []),
    ];
    return (
      <Item
        key={messageKey(message)}
        leading={
          person ? (
            <Avatar name={person.name || person.email} email={person.email} />
          ) : undefined
        }
        title={
          recipients
            ? names(message.to) || "No recipients"
            : person
              ? who(person)
              : "Unknown"
        }
        subtitle={recipients ? undefined : domainOf(person)}
        meta={when(message.date)}
        headline={message.subject || "No subject"}
        description={message.preview || undefined}
        footer={marks.length ? <>{marks}</> : undefined}
        unread={message.unread}
        selected={messageKey(message) === inspected}
        onPress={() => open(message)}
        menu={actions(message)}
        drag={dragKey(message)}
      />
    );
  };

  const name = folder ? folderName(folder) : "Inbox";
  const error =
    (tab === "needs" ? needs.error : list.error) ||
    folders.error ||
    mark.error ||
    move.error ||
    remove.error;
  const loading = tab === "needs" ? needs.loading : list.loading;
  const position = shown
    ? `${tab === "needs" ? "Needs you" : name} · ${at + 1} of ${rows.length}`
    : "";
  return (
    <Page
      title={tab === "needs" ? "Needs you" : unread ? `${name} · Unread` : name}
      subtitle={compact ? undefined : account.address}
      search={{
        placeholder:
          tab === "needs" ? "Search what needs you" : `Search ${name}`,
        value: query,
        onChange: setQuery,
      }}
      actions={
        <>
          <Tabs
            items={[
              {
                value: "needs",
                label: "Needs you",
                ...(needs.messages ? { count: needs.messages.length } : {}),
              },
              {
                value: "all",
                label: "All",
                ...(list.total !== null ? { count: list.total } : {}),
              },
            ]}
            value={tab}
            onChange={(value) => {
              onTab(value === "needs" ? "needs" : "all");
              open(undefined);
            }}
          />
          <IconButton icon="square-pen" label="Write" onPress={write} />
        </>
      }
      inspector={
        shown
          ? {
              title: position,
              wide: true,
              onClose: () => open(undefined),
              actions: (
                <>
                  <IconButton
                    icon="chevron-up"
                    label="Previous"
                    disabled={at <= 0}
                    onPress={() => step(-1)}
                  />
                  <IconButton
                    icon="chevron-down"
                    label="Next"
                    disabled={at >= rows.length - 1}
                    onPress={() => step(1)}
                  />
                  {hasArchive(shown) ? (
                    <IconButton
                      icon="check"
                      label="Done"
                      onPress={() => archive(shown)}
                    />
                  ) : null}
                  <Menu
                    label="More"
                    items={[
                      ...(loaded && !loaded.draft
                        ? [
                            {
                              title: "Reply",
                              icon: "reply",
                              shortcut: "R",
                              onPress: () => setFocus((was) => was + 1),
                            },
                            {
                              title: "Reply all",
                              icon: "reply-all",
                              onPress: replyAll,
                            },
                            {
                              title: "Forward",
                              icon: "forward",
                              onPress: () =>
                                compose(answer(loaded, "forward", own)),
                            },
                            { divider: true as const },
                          ]
                        : []),
                      ...actions(shown),
                    ]}
                  />
                </>
              ),
              content: (
                <Reading
                  key={inspected}
                  account={accountOf(shown)}
                  summary={shown}
                  reply={replies[messageKey(shown)]}
                  setReply={(draft) => setReply(messageKey(shown), draft)}
                  focus={focus}
                  active={!composing}
                  onLoaded={setLoaded}
                  onSent={() => tab === "needs" && step(1)}
                  onGone={() => {
                    leave(shown);
                    reload();
                  }}
                  compose={compose}
                />
              ),
            }
          : undefined
      }
      menu={[
        { title: "Write", icon: "square-pen", shortcut: "C", onPress: write },
        { title: "Refresh", icon: "refresh-cw", onPress: reload },
        { section: "Show" },
        {
          title: "All messages",
          checked: !unread,
          onPress: () => setUnread(false),
        },
        {
          title: "Unread only",
          checked: unread,
          onPress: () => {
            setUnread(true);
            onTab("all");
          },
        },
      ]}
    >
      <Stack gap={12}>
        {error ? <Text tone="danger">{error}</Text> : null}
        {loading ? (
          <Spinner />
        ) : rows.length ? (
          grouped(rows, (message) => groupOf(message.date, now)).map(
            (group) => (
              <List key={group.title} title={group.title} plain>
                {group.items.map(row)}
              </List>
            ),
          )
        ) : error ? null : (
          <Empty>
            {asked || unread
              ? "No messages match"
              : tab === "needs"
                ? "Nothing needs you"
                : "No messages"}
          </Empty>
        )}
        {tab === "all" && list.next ? (
          <Stack align="center">
            <Button
              title="Load more"
              variant="ghost"
              busy={list.busy}
              onPress={list.loadMore}
            />
          </Stack>
        ) : null}
        {compact ? null : (
          <Hints
            keys={[
              ["j k", "move"],
              ["e", "done"],
              ["r", "reply"],
              ["c", "write"],
              ["/", "search"],
            ]}
          />
        )}
      </Stack>
    </Page>
  );
}
