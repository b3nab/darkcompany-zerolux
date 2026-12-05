import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  Empty,
  Heading,
  Icon,
  IconButton,
  Item,
  Kbd,
  List,
  Menu,
  Page,
  Sheet,
  Stack,
  Text,
  useAction,
  useActors,
  useCompact,
  useEvent,
  useShortcuts,
  useToast,
} from "@zerolux/ui";
import type { MenuEntry, RowAction } from "@zerolux/ui";
import { Reading, chip } from "./message";
import type { Answer } from "./message";
import {
  conversationChips,
  conversationKey,
  countLine,
  folderIcon,
  folderName,
  groupOf,
  grouped,
  inFolder,
  joined,
  keyOf,
  names,
  ordered,
  resultsLine,
  sentLike,
  shortcuts,
  single,
  snippet,
  tap,
  when,
  who,
  writersLine,
} from "./model";
import type {
  Account,
  Conversation,
  Draft,
  Folder,
  Place,
  Summary,
} from "./model";

interface Page {
  threads: Conversation[];
  next: string | null;
  total: number | null;
}

/** What a move gave back: each id with its new one, and where they went. */
interface Moved {
  moved?: Record<string, string>;
  folder?: string | null;
}

/** What a conversation carries when dragged: its account, its folder, its messages' ids. */
export const dragKey = (conversation: Conversation, folder: string) =>
  keyOf(
    conversation.account,
    folder,
    inFolder(conversation, folder)
      .map((each) => each.id)
      .join("\t") || conversation.latest.id,
  );

/** A value once it has stopped changing for a moment: words typed in a search. */
function useSettled<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * Conversations from one folder or several (every inbox), a page at a time, as one list, the
 * latest first. What was loaded is read again whole when something changes; a new search
 * keeps the rows shown until its own come.
 */
function useConversations(inputs: Record<string, unknown>[]) {
  const { run } = useAction("threads");
  const asked = JSON.stringify(inputs);
  const [read, setRead] = useState<{ asked: string; pages: Page[] }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reads = useRef(0);
  const before = useRef<Page[]>([]);
  before.current = read?.asked === asked ? read.pages : [];
  const load = useCallback(
    async (keep: boolean) => {
      const at = ++reads.current;
      const sources = JSON.parse(asked) as Record<string, unknown>[];
      try {
        const got = await Promise.all(
          sources.map((input, index) => {
            // As many as were shown, so a list read again stays as long.
            const shown = keep ? before.current[index]?.threads.length : 0;
            return run(
              shown && shown > 50 ? { ...input, limit: shown } : input,
            ) as Promise<Page>;
          }),
        );
        if (at !== reads.current) return;
        setRead({ asked, pages: got });
        setError("");
      } catch (e) {
        if (at === reads.current) setError(String((e as Error)?.message ?? e));
      }
    },
    [asked, run],
  );
  useEffect(() => void load(false), [load]);
  const current = read?.asked === asked ? read.pages : undefined;
  const loadMore = () => {
    if (!current) return;
    setBusy(true);
    const sources = JSON.parse(asked) as Record<string, unknown>[];
    tap(
      Promise.all(
        current.map((page, index) =>
          page.next
            ? (run({ ...sources[index], cursor: page.next }) as Promise<Page>)
            : Promise.resolve(undefined),
        ),
      )
        .then((more) =>
          setRead((was) =>
            was?.asked === asked
              ? {
                  asked,
                  pages: was.pages.map((page, index) => {
                    const next = more[index];
                    return next
                      ? {
                          ...page,
                          next: next.next,
                          threads: [...page.threads, ...next.threads],
                        }
                      : page;
                  }),
                }
              : was,
          ),
        )
        .finally(() => setBusy(false)),
    );
  };
  const shown = current ?? read?.pages;
  return {
    conversations: joined(shown?.map((page) => page.threads) ?? []),
    next: shown?.some((page) => page.next) ?? false,
    /** Nothing to show yet: no read has come for this place. */
    loading: !read && !error,
    error,
    busy,
    loadMore,
    reload: () => void load(true),
  };
}

/** The keys and what they do, by group: opened with `?`. */
function KeysSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Keyboard shortcuts">
      <Stack gap={18}>
        {shortcuts.map((group) => (
          <Stack key={group.title} gap={8}>
            <Heading level={3}>{group.title}</Heading>
            {group.keys.map(([keys, what]) => (
              <Stack
                key={keys}
                direction="row"
                justify="between"
                align="center"
              >
                <Text size="sm">{what}</Text>
                <Kbd keys={keys} />
              </Stack>
            ))}
          </Stack>
        ))}
      </Stack>
    </Sheet>
  );
}

/** How many rows show their shape while the first page comes. */
const COMING = 14;

/**
 * The mailbox as a page: what needs a person, every inbox, or a folder, one conversation per
 * line grouped by day; searched, paged, acted on by hover, menu and keys; a conversation read
 * over the list, which keeps its place, with the answer closed until asked for.
 */
export function Mailbox({
  place,
  accounts,
  folders,
  needs,
  write,
  compose,
  replies,
  setReply,
  composing,
}: {
  place: Place;
  accounts: Account[];
  /** Each account's folders, as the side read them. */
  folders: Record<string, Folder[]>;
  needs: {
    messages: Summary[] | undefined;
    error: string;
    loading: boolean;
    reload: () => void;
  };
  write: () => void;
  compose: (draft: Draft) => void;
  /** Answers being written, by conversation: open under it while there. */
  replies: Record<string, Draft>;
  setReply: (key: string, draft: Draft | undefined) => void;
  /** Something is open over the page: its keys are its own. */
  composing: boolean;
}) {
  const toast = useToast();
  const compact = useCompact();
  const actors = useActors();
  const account =
    (place.kind === "folder" &&
      accounts.find((each) => each.id === place.account)) ||
    accounts[0]!;
  const foldersOf = (id: string) => ordered(folders[id] ?? []);
  const all = foldersOf(account.id);
  const folder =
    place.kind === "folder"
      ? all.find((each) =>
          place.folder ? each.id === place.folder : each.role === "inbox",
        )
      : undefined;
  const [query, setQuery] = useState("");
  const asked = useSettled(query.trim(), 250);
  const [unread, setUnread] = useState(false);
  const [opened, setOpened] = useState<string>();
  const [cursor, setCursor] = useState<string>();
  const [help, setHelp] = useState(false);
  // An answer asked for: the reader opens it once it has read what it answers.
  const [pending, setPending] = useState<Answer>();
  const [focus, setFocus] = useState(0);

  const filters = {
    ...(asked ? { query: asked } : {}),
    ...(unread ? { unread: true } : {}),
  };
  const list = useConversations(
    place.kind === "folder"
      ? [
          {
            account: place.account,
            ...(place.folder ? { folder: place.folder } : {}),
            ...filters,
          },
        ]
      : place.kind === "inboxes"
        ? accounts.map((each) => ({ account: each.id, ...filters }))
        : [],
  );
  const reload = () => {
    if (place.kind !== "needs") list.reload();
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
            (!unread || message.unread) &&
            (!asked ||
              `${message.from ? who(message.from) : ""} ${message.from?.email ?? ""} ${message.subject} ${message.preview} ${message.note?.summary ?? ""}`
                .toLowerCase()
                .includes(asked.toLowerCase())),
        )
        .sort((a, b) => b.date - a.date)
        .map(single),
    [needs.messages, asked, unread],
  );
  const rows = place.kind === "needs" ? waiting : list.conversations;
  const at = rows.findIndex((each) => conversationKey(each) === opened);
  const shown = rows[at];
  const marked = rows.findIndex((each) => conversationKey(each) === cursor);
  // What the keys act on: the conversation read, else the row the keys are on.
  const target = shown ?? rows[marked];
  const accountOf = (conversation: Conversation) =>
    accounts.find((each) => each.id === conversation.account) ?? account;
  // The folder a conversation is listed from: what archiving and deleting take it out of.
  const listedIn = (conversation: Conversation) =>
    place.kind === "folder" && place.folder
      ? place.folder
      : place.kind === "needs"
        ? conversation.latest.folder
        : "INBOX";
  const listed = (conversation: Conversation) => {
    const here = inFolder(conversation, listedIn(conversation));
    return here.length ? here : [conversation.latest];
  };
  const unreadOf = (conversation: Conversation) =>
    conversation.messages.filter((each) => each.unread && !each.draft);

  const markRead = (conversation: Conversation) => {
    const ids = unreadOf(conversation).map((each) => each.id);
    if (ids.length)
      done(mark.run({ account: conversation.account, ids, read: true }));
  };
  const open = (conversation: Conversation | undefined) => {
    setOpened(conversation && conversationKey(conversation));
    if (conversation) {
      setCursor(conversationKey(conversation));
      markRead(conversation);
    }
  };
  const close = () => {
    setOpened(undefined);
    setPending(undefined);
  };
  const step = (by: number) => {
    if (!rows.length) return;
    const from = shown ? at : marked;
    const next =
      rows[
        from < 0
          ? by > 0
            ? 0
            : rows.length - 1
          : Math.min(rows.length - 1, Math.max(0, from + by))
      ]!;
    if (shown) {
      if (next !== shown) open(next);
    } else setCursor(conversationKey(next));
  };
  /** Gone from the list: the next one takes its place, read or under the keys. */
  const leave = (conversation: Conversation) => {
    const key = conversationKey(conversation);
    const index = rows.findIndex((each) => conversationKey(each) === key);
    const next = rows[index + 1] ?? rows[index - 1];
    const then = next && next !== conversation ? next : undefined;
    if (key === opened) {
      if (then) open(then);
      else close();
    }
    if (key === cursor) setCursor(then && conversationKey(then));
  };
  const inArchive =
    place.kind === "folder" && folder?.role === "archive" && !asked;
  const inTrash = place.kind === "folder" && folder?.role === "trash" && !asked;
  /** Moved out of sight, with the way to bring it back where it was. */
  const undoable = (
    conversation: Conversation,
    work: Promise<unknown>,
    title: string,
  ) => {
    const from = listed(conversation)[0]!.folder;
    leave(conversation);
    done(
      work.then((result) => {
        const { moved = {}, folder: to } = (result ?? {}) as Moved;
        const back = Object.values(moved);
        toast({
          title,
          ...(back.length && to
            ? {
                action: {
                  title: "Undo",
                  onPress: () =>
                    done(
                      move.run({
                        account: conversation.account,
                        ids: back,
                        folder: from,
                        from: to,
                      }),
                    ),
                },
              }
            : {}),
        });
      }),
    );
  };
  const ids = (conversation: Conversation) =>
    listed(conversation).map((each) => each.id);
  const archive = (conversation: Conversation) =>
    undoable(
      conversation,
      move.run({
        account: conversation.account,
        ids: ids(conversation),
        folder: "archive",
        from: listedIn(conversation),
      }),
      "Archived",
    );
  const discard = (conversation: Conversation) =>
    undoable(
      conversation,
      remove.run({ account: conversation.account, ids: ids(conversation) }),
      inTrash ? "Deleted for good" : "Deleted",
    );
  const toggleRead = (conversation: Conversation) => {
    if (conversation.unread) return markRead(conversation);
    if (conversationKey(conversation) === opened) close();
    done(
      mark.run({
        account: conversation.account,
        ids: [conversation.latest.id],
        read: false,
      }),
    );
  };
  const flag = (conversation: Conversation) =>
    done(
      mark.run({
        account: conversation.account,
        ids: [conversation.latest.id],
        flagged: !conversation.flagged,
      }),
    );
  const targets = (conversation: Conversation) =>
    foldersOf(conversation.account).filter(
      (each) => each.id !== listed(conversation)[0]!.folder,
    );
  const moveItems = (conversation: Conversation): MenuEntry[] =>
    targets(conversation).map((to) => ({
      title: folderName(to),
      icon: folderIcon(to),
      onPress: () =>
        undoable(
          conversation,
          move.run({
            account: conversation.account,
            ids: ids(conversation),
            folder: to.id,
            from: listedIn(conversation),
          }),
          `Moved to ${folderName(to)}`,
        ),
    }));

  const quick = (conversation: Conversation): RowAction[] => [
    ...(inArchive
      ? []
      : [
          {
            icon: "archive",
            label: "Archive",
            shortcut: "e",
            onPress: () => archive(conversation),
          },
        ]),
    {
      icon: conversation.unread ? "mail-open" : "mail",
      label: conversation.unread ? "Mark as read" : "Mark as unread",
      shortcut: "u",
      onPress: () => toggleRead(conversation),
    },
    {
      icon: "trash-2",
      label: inTrash ? "Delete forever" : "Delete",
      shortcut: "#",
      tone: "danger",
      onPress: () => discard(conversation),
    },
  ];
  const actions = (conversation: Conversation): MenuEntry[] => {
    const moves = moveItems(conversation);
    return [
      {
        title: conversation.unread ? "Mark as read" : "Mark as unread",
        icon: conversation.unread ? "mail-open" : "mail",
        shortcut: "U",
        onPress: () => toggleRead(conversation),
      },
      {
        title: conversation.flagged ? "Unflag" : "Flag",
        icon: conversation.flagged ? "star-off" : "star",
        shortcut: "S",
        onPress: () => flag(conversation),
      },
      { divider: true },
      ...(moves.length
        ? [{ title: "Move to", icon: "folder-input", items: moves }]
        : []),
      ...(inArchive
        ? []
        : [
            {
              title: "Archive",
              icon: "archive",
              shortcut: "E",
              onPress: () => archive(conversation),
            },
          ]),
      { divider: true },
      {
        title: inTrash ? "Delete forever" : "Delete",
        icon: "trash-2",
        tone: "danger",
        shortcut: "#",
        onPress: () => discard(conversation),
      },
    ];
  };

  /** An answer under the conversation, read or opened for it, its words ready to be typed. */
  const answer = (how: Answer) => {
    if (!shown && target) open(target);
    if (!shown && !target) return;
    setPending(how);
    setFocus((count) => count + 1);
  };
  useShortcuts(
    {
      j: () => step(1),
      arrowdown: () => step(1),
      k: () => step(-1),
      arrowup: () => step(-1),
      enter: () => !shown && target && open(target),
      o: () => !shown && target && open(target),
      e: () => target && !inArchive && archive(target),
      u: () => target && toggleRead(target),
      s: () => target && flag(target),
      "#": () => target && discard(target),
      r: () => answer("reply"),
      a: () => answer("reply_all"),
      f: () => answer("forward"),
      c: write,
      "?": () => setHelp(true),
      escape: () => (shown ? close() : setCursor(undefined)),
    },
    !composing && !help,
  );

  const recipients = place.kind === "folder" && sentLike(folder);
  const nameOf = (id: string) => actors.find((actor) => actor.id === id)?.name;
  const now = new Date();
  const row = (conversation: Conversation) => {
    const key = conversationKey(conversation);
    const latest = conversation.latest;
    const chips = conversationChips(conversation, nameOf).slice(0, 2);
    const drafted = conversation.messages.some(
      (each) => each.draft && !each.agent,
    );
    const marks = [
      ...chips.map(chip),
      ...(drafted
        ? [
            <Badge key="draft" tone="warning">
              Draft
            </Badge>,
          ]
        : []),
      ...(conversation.flagged
        ? [<Icon key="flag" name="star" size={13} tone="warning" />]
        : []),
      ...(conversation.has_attachments
        ? [<Icon key="files" name="paperclip" size={13} tone="muted" />]
        : []),
    ];
    const noted = place.kind === "needs" ? latest.note?.summary : undefined;
    return (
      <Item
        key={key}
        layout="line"
        title={
          recipients
            ? names(latest.to) || "No recipients"
            : writersLine(conversation) || "Unknown"
        }
        count={conversation.count}
        meta={when(conversation.date)}
        headline={conversation.subject || "No subject"}
        description={noted || snippet(latest.preview) || undefined}
        footer={marks.length ? <>{marks}</> : undefined}
        unread={conversation.unread}
        selected={key === cursor}
        onPress={() => open(conversation)}
        menu={actions(conversation)}
        actions={quick(conversation)}
        drag={dragKey(conversation, listed(conversation)[0]!.folder)}
      />
    );
  };

  const name =
    place.kind === "needs"
      ? "Needs you"
      : place.kind === "inboxes"
        ? "All inboxes"
        : folder
          ? folderName(folder)
          : "Inbox";
  const unreadInboxes = accounts
    .flatMap((each) => foldersOf(each.id))
    .filter((each) => each.role === "inbox")
    .reduce((sum, each) => sum + (each.unread ?? 0), 0);
  const loading = place.kind === "needs" ? needs.loading : list.loading;
  const subtitle = asked
    ? resultsLine(rows.length, place.kind !== "needs" && list.next, asked)
    : unread
      ? "Unread only"
      : place.kind === "needs"
        ? needs.messages?.length
          ? `${needs.messages.length} waiting`
          : ""
        : place.kind === "inboxes"
          ? unreadInboxes
            ? `${unreadInboxes} unread`
            : ""
          : countLine(folder);
  const error =
    (place.kind === "needs" ? needs.error : list.error) ||
    mark.error ||
    move.error ||
    remove.error;
  const filtered = Boolean(asked || unread);

  const more: MenuEntry[] = shown
    ? [
        {
          title: "Reply",
          icon: "reply",
          shortcut: "R",
          onPress: () => answer("reply"),
        },
        {
          title: "Reply all",
          icon: "reply-all",
          shortcut: "A",
          onPress: () => answer("reply_all"),
        },
        {
          title: "Forward",
          icon: "forward",
          shortcut: "F",
          onPress: () => answer("forward"),
        },
        { divider: true as const },
        {
          title: shown.flagged ? "Unflag" : "Flag",
          icon: shown.flagged ? "star-off" : "star",
          shortcut: "S",
          onPress: () => flag(shown),
        },
      ]
    : [];

  return (
    <>
      <Page
        title={name}
        subtitle={subtitle || undefined}
        search={{
          placeholder: "Search",
          value: query,
          onChange: setQuery,
        }}
        inspector={
          shown
            ? {
                cover: true,
                title: `${at + 1} of ${rows.length}`,
                onClose: close,
                actions: (
                  <>
                    {quick(shown).map((action) => (
                      <IconButton
                        key={action.label}
                        icon={action.icon}
                        label={action.label}
                        shortcut={compact ? undefined : action.shortcut}
                        onPress={action.onPress}
                      />
                    ))}
                    {!compact && targets(shown).length ? (
                      <Menu
                        label="Move to"
                        icon="folder-input"
                        items={moveItems(shown)}
                      />
                    ) : null}
                    <Menu label="More" items={more} />
                    <IconButton
                      icon="chevron-up"
                      label="Previous"
                      shortcut={compact ? undefined : "k"}
                      disabled={at <= 0}
                      onPress={() => step(-1)}
                    />
                    <IconButton
                      icon="chevron-down"
                      label="Next"
                      shortcut={compact ? undefined : "j"}
                      disabled={at >= rows.length - 1}
                      onPress={() => step(1)}
                    />
                  </>
                ),
                content: (
                  <Reading
                    key={opened}
                    account={accountOf(shown)}
                    conversation={shown}
                    reply={replies[conversationKey(shown)]}
                    setReply={(draft) =>
                      setReply(conversationKey(shown), draft)
                    }
                    asked={pending}
                    onAsked={() => setPending(undefined)}
                    answer={answer}
                    focus={focus}
                    active={!composing && !help}
                    onSent={() => markRead(shown)}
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
          {
            title: "New message",
            icon: "square-pen",
            shortcut: "C",
            onPress: write,
          },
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
            onPress: () => setUnread(true),
          },
          // Keys are a computer's: phones have none.
          ...(compact
            ? []
            : [
                { divider: true as const },
                {
                  title: "Keyboard shortcuts",
                  icon: "keyboard",
                  shortcut: "?",
                  onPress: () => setHelp(true),
                },
              ]),
        ]}
      >
        {error ? <Text tone="danger">{error}</Text> : null}
        {loading ? (
          <List plain>
            {Array.from({ length: COMING }, (_, index) => (
              <Item key={index} layout="line" title="" loading />
            ))}
          </List>
        ) : rows.length ? (
          <Stack gap={8}>
            {grouped(rows, (each) => groupOf(each.date, now)).map((group) => (
              <List key={group.title} title={group.title} plain>
                {group.items.map(row)}
              </List>
            ))}
            {place.kind !== "needs" && list.next ? (
              <Stack align="center">
                <Button
                  title="Load more"
                  variant="ghost"
                  busy={list.busy}
                  onPress={list.loadMore}
                />
              </Stack>
            ) : null}
          </Stack>
        ) : error ? null : filtered ? (
          <Empty icon="search">No messages match</Empty>
        ) : place.kind === "needs" ? (
          <Empty icon="circle-check">Nothing needs you</Empty>
        ) : folder?.role === "inbox" || place.kind === "inboxes" ? (
          <Empty icon="circle-check">You're all caught up</Empty>
        ) : (
          <Empty icon={folder ? folderIcon(folder) : "inbox"}>
            No messages
          </Empty>
        )}
      </Page>
      <KeysSheet open={help} onClose={() => setHelp(false)} />
    </>
  );
}
