import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Divider,
  FileButton,
  Heading,
  Html,
  Icon,
  IconButton,
  Input,
  Item,
  List,
  Markdown,
  Spinner,
  Stack,
  Text,
  useAction,
  useActionResult,
  useActors,
  useCompact,
  useDownload,
  useEvent,
  useShortcuts,
  useUpload,
} from "@zerolux/ui";
import type { PickedFile } from "@zerolux/ui";
import { Addresses, useSend, useSuggest } from "./composer";
import {
  addressed,
  composeOf,
  conversationChips,
  fromDraft,
  inlineReply,
  neutralised,
  outgoing,
  ownWords,
  size,
  snippet,
  tap,
  when,
  who,
} from "./model";
import type {
  Account,
  Address,
  Attachment,
  Chip,
  Conversation,
  Draft,
  Message,
  Summary,
  Upload,
} from "./model";

/** A chip as a Badge: agents', people's and what waits in their lights, with a dot. */
export const chip = ({ text, tone }: Chip) => (
  <Badge
    key={text}
    tone={tone}
    dot={tone === "agent" || tone === "human" || tone === "attention"}
  >
    {text}
  </Badge>
);

/** The workspace's people and agents. */
type Actors = ReturnType<typeof useActors>;

/** "me" for the account's own address, else the name. */
const named = (address: Address, own: string) =>
  address.email.toLowerCase() === own.toLowerCase() ? "me" : who(address);

/** Whom it went to, in one quiet line: `to me, cc Leo Park`. */
function toLine(message: Message, own: string) {
  const to = message.to.map((each) => named(each, own)).join(", ");
  const cc = message.cc.map((each) => named(each, own)).join(", ");
  return [to && `to ${to}`, cc && `cc ${cc}`].filter(Boolean).join(", ");
}

/** When it came, as a reader looks for it: today's hour, or the day and the hour. */
function sentAt(at: number, now = new Date()) {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (date.toDateString() === now.toDateString()) return `Today ${time}`;
  return `${date.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  })}, ${time}`;
}

/** What an agent or a person noted on a message: who, what they did, the gist. */
function NoteCard({ summary, actors }: { summary: Summary; actors: Actors }) {
  const note = summary.note;
  if (!note?.summary) return null;
  const by = actors.find((actor) => actor.id === note.by);
  const drafted =
    summary.agent?.did === "drafted" && summary.agent.id === note.by;
  return (
    <Card>
      <Stack direction="row" gap={8} align="center">
        {by ? <Avatar actorId={by.id} size="sm" /> : null}
        <Text size="sm" tone={by?.kind === "human" ? "human" : "agent"}>
          {by?.name ?? "Note"}
        </Text>
        <Text size="sm" tone="muted">
          {drafted ? "drafted your reply" : "read it"}
        </Text>
      </Stack>
      <Text>{note.summary}</Text>
    </Card>
  );
}

/** What an answer is, in a word. */
const answerTitle = (draft: Draft) =>
  draft.draft
    ? "Draft"
    : draft.forward
      ? "Forward"
      : draft.reply_all
        ? "Reply all"
        : "Reply";

/**
 * The answer written under a message: its recipients without boxes, the words, the files,
 * then Send, Attach and Discard; an agent's draft shown as theirs. Send waits a moment, with
 * Undo; ⌘↵ sends.
 */
function ReplyBox({
  account,
  message,
  draft,
  setDraft,
  focus,
  active,
  onSent,
  onWent,
  onEdit,
  onDiscard,
  agent,
}: {
  account: Account;
  message: Message;
  draft: Draft;
  setDraft: (draft: Draft | undefined) => void;
  /** Raised to put the cursor in the words, as `r` does. */
  focus: number;
  /** Its keys work: nothing over it. */
  active: boolean;
  /** It is going: its words, then whether it went (else it came back, undone or refused). */
  onSent: (text: string) => void;
  onWent: (went: boolean) => void;
  /** Opened in a window, with the files going with it. */
  onEdit: (files: Upload[]) => void;
  onDiscard: () => void;
  /** For an agent's draft: the agent's name. */
  agent?: string;
}) {
  const send = useSend();
  const compact = useCompact();
  const suggest = useSuggest();
  const upload = useUpload("upload");
  const [files, setFiles] = useState<Upload[]>([]);
  const [asked, setCopies] = useState(false);
  const copies = asked || Boolean(draft.cc);
  const set = (fields: Partial<Draft>) => setDraft({ ...draft, ...fields });
  const ready =
    addressed(draft) &&
    Boolean(draft.text.trim() || draft.forward || files.length) &&
    !upload.busy;
  const attach = async (picked: PickedFile[]) => {
    for (const { file, name } of picked) {
      const done = (await upload
        .upload(file, name, { name })
        .catch(() => undefined)) as { upload: Upload } | undefined;
      if (done) setFiles((was) => [...was, done.upload]);
    }
  };
  const go = () => {
    if (!ready) return;
    const kept = draft;
    send(
      composeOf(
        outgoing(draft, message),
        files.map((file) => file.id),
      ),
      () => {
        setDraft(kept);
        onWent(false);
      },
      () => onWent(true),
    );
    setDraft(undefined);
    onSent(draft.text);
  };
  useShortcuts({ "mod+enter": go }, active);
  return (
    <Card>
      <Stack gap={2}>
        <Stack direction="row" gap={8} align="center">
          <Icon
            name={
              draft.draft
                ? "file-pen"
                : draft.forward
                  ? "forward"
                  : draft.reply_all
                    ? "reply-all"
                    : "reply"
            }
            tone="muted"
            size={14}
          />
          <Text size="sm" tone="muted">
            {answerTitle(draft)}
          </Text>
          {agent ? (
            <Badge tone="agent" dot>
              {`Drafted by ${agent}`}
            </Badge>
          ) : null}
        </Stack>
        <Addresses
          label="To"
          plain
          value={draft.to}
          onChange={(to) => set({ to })}
          suggest={suggest}
          autoFocus={Boolean(draft.forward) && !draft.to && focus > 0}
          accessory={
            copies ? undefined : (
              <Button
                title="Cc"
                variant="ghost"
                onPress={() => setCopies(true)}
              />
            )
          }
        />
        {copies ? (
          <Addresses
            label="Cc"
            plain
            value={draft.cc}
            onChange={(cc) => set({ cc })}
            suggest={suggest}
          />
        ) : null}
        <Input
          key={focus}
          multiline
          plain
          lines={8}
          autoFocus={focus > 0 && !(draft.forward && !draft.to)}
          value={draft.text}
          placeholder={
            draft.draft
              ? "Write a message"
              : draft.forward
                ? "Add a note"
                : `Reply to ${message.from ? who(message.from) : "them"}`
          }
          onChange={(text) => set({ text })}
        />
        <Files
          files={files}
          onRemove={(file) =>
            setFiles((was) => was.filter((each) => each !== file))
          }
        />
        {upload.error ? (
          <Text tone="danger" size="sm">
            {upload.error}
          </Text>
        ) : null}
      </Stack>
      <Stack direction="row" justify="between" align="center">
        <Stack direction="row" gap={6} align="center">
          <Button
            title="Send"
            icon="send"
            variant="primary"
            shortcut={compact ? undefined : "mod+enter"}
            disabled={!ready}
            onPress={go}
          />
          <FileButton
            title="Attach"
            variant="ghost"
            multiple
            busy={upload.busy}
            onFiles={(picked) => void attach(picked)}
          />
          {draft.draft ? (
            <Button
              title="Edit"
              variant="ghost"
              onPress={() => onEdit(files)}
            />
          ) : (
            <Button
              title="Open in window"
              variant="ghost"
              onPress={() => onEdit(files)}
            />
          )}
        </Stack>
        <Stack direction="row" gap={6} align="center">
          {account.address ? (
            <Text size="sm" tone="muted">
              {`from ${account.address}`}
            </Text>
          ) : null}
          <IconButton icon="trash-2" label="Discard" onPress={onDiscard} />
        </Stack>
      </Stack>
    </Card>
  );
}

/** Files going with an answer, each with its size and a way to take it out. */
function Files({
  files,
  onRemove,
}: {
  files: Upload[];
  onRemove: (file: Upload) => void;
}) {
  if (!files.length) return null;
  return (
    <Stack direction="row" gap={6}>
      {files.map((file) => (
        <Stack key={file.id} direction="row" gap={0} align="center">
          <Badge tone="accent" icon="paperclip">
            {`${file.name} · ${size(file.size)}`}
          </Badge>
          <IconButton
            icon="x"
            label={`Remove ${file.name}`}
            onPress={() => onRemove(file)}
          />
        </Stack>
      ))}
    </Stack>
  );
}

/** An icon for a file, by its kind. */
function fileIcon(attachment: Attachment) {
  const type = attachment.content_type;
  const name = attachment.name.toLowerCase();
  if (type.startsWith("image/")) return "file-image";
  if (/\.(xlsx?|csv|numbers|ods)$/.test(name)) return "file-spreadsheet";
  if (type === "application/pdf" || name.endsWith(".pdf")) return "file-text";
  if (/\.(zip|gz|tar|7z|rar)$/.test(name)) return "file-archive";
  if (type.startsWith("audio/")) return "file-audio";
  if (type.startsWith("video/")) return "file-video";
  return "file";
}

/** A message's files as tiles, each downloaded on a press or kept in Storage. */
function Attachments({
  account,
  message,
}: {
  account: Account;
  message: Message;
}) {
  const download = useDownload("attachment");
  const keep = useAction("save_attachment");
  const [kept, setKept] = useState<number[]>([]);
  const file = (attachment: Attachment) => ({
    account: account.id,
    id: message.id,
    index: attachment.index,
  });
  const save = (attachment: Attachment) =>
    tap(
      keep
        .run(file(attachment))
        .then(() => setKept((was) => [...was, attachment.index])),
    );
  if (!message.attachments.length) return null;
  return (
    <Stack gap={6}>
      <Stack direction="row" gap={8}>
        {message.attachments.map((attachment) => (
          <Card
            key={attachment.index}
            onPress={() => void download.download(file(attachment))}
            menu={[
              {
                title: "Download",
                icon: "download",
                onPress: () => void download.download(file(attachment)),
              },
              {
                title: "Save to Files",
                icon: "hard-drive-download",
                onPress: () => save(attachment),
              },
            ]}
          >
            <Stack direction="row" gap={10} align="center">
              <Icon name={fileIcon(attachment)} size={20} tone="muted" />
              <Stack gap={0}>
                <Text size="sm">{attachment.name}</Text>
                <Text size="sm" tone="muted">
                  {kept.includes(attachment.index)
                    ? `${size(attachment.size)} · Saved to Files`
                    : size(attachment.size)}
                </Text>
              </Stack>
            </Stack>
          </Card>
        ))}
      </Stack>
      {download.error || keep.error ? (
        <Text tone="danger" size="sm">
          {download.error || keep.error}
        </Text>
      ) : null}
    </Stack>
  );
}

/** How an answer opens: to whom it asks, or forwarded. */
export type Answer = "reply" | "reply_all" | "forward";

/** Items in runs of those alike, in their order: folded messages between open ones. */
function runs<T>(items: T[], open: (item: T) => boolean) {
  const found: { open: boolean; items: T[] }[] = [];
  for (const item of items) {
    const is = open(item);
    const last = found.at(-1);
    if (last?.open === is) last.items.push(item);
    else found.push({ open: is, items: [item] });
  }
  return found;
}

/** Who wrote a message, as a conversation says it: "me" for the account. */
const writer = (message: Summary, own: string) =>
  message.from ? named(message.from, own) : "Unknown";

/**
 * One message of a conversation, read whole: who wrote it and to whom, when, its body as it
 * was written and its files. Earlier ones fold back to a line from their header.
 */
function Whole({
  account,
  summary,
  last,
  onFold,
  onLoaded,
}: {
  account: Account;
  summary: Summary;
  /** The latest: it stays open. */
  last: boolean;
  onFold: () => void;
  onLoaded?: (message: Message) => void;
}) {
  const compact = useCompact();
  const [images, setImages] = useState(false);
  const read = useActionResult<{ message: Message }>("message", {
    account: account.id,
    id: summary.id,
    ...(images ? { images: true } : {}),
  });
  const message = read.data?.message;
  useEffect(() => {
    if (message) onLoaded?.(message);
    // Told once per message read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message]);
  const own = account.address;
  const from = message?.from ?? summary.from;
  const to = message ? toLine(message, own) : "";
  // A phone has no room for the address beside the name: it goes under it.
  const second = [compact && from?.name ? from.email : "", to]
    .filter(Boolean)
    .join(" · ");
  return (
    <Stack gap={16}>
      <Stack direction="row" justify="between" align="start" gap={12}>
        <Stack direction="row" gap={12} align="center">
          {from ? (
            <Avatar name={from.name || from.email} email={from.email} />
          ) : null}
          <Stack gap={2}>
            <Stack direction="row" gap={8} align="center">
              <Heading level={3}>{from ? who(from) : "Unknown"}</Heading>
              {from?.name && !compact ? (
                <Text size="sm" tone="muted">
                  {from.email}
                </Text>
              ) : null}
            </Stack>
            {second ? (
              <Text size="sm" tone="muted">
                {second}
              </Text>
            ) : null}
          </Stack>
        </Stack>
        <Stack direction="row" gap={2} align="center">
          <Text size="sm" tone="muted">
            {sentAt(summary.date)}
          </Text>
          {last ? null : (
            <IconButton icon="chevron-up" label="Fold" onPress={onFold} />
          )}
        </Stack>
      </Stack>
      {!message ? (
        read.error ? (
          <Text tone="danger">{read.error}</Text>
        ) : (
          <Spinner />
        )
      ) : message.html ? (
        <Html
          html={message.html}
          onAllowRemote={images ? undefined : () => setImages(true)}
        />
      ) : (
        <Plain text={message.text} />
      )}
      {message ? <Attachments account={account} message={message} /> : null}
    </Stack>
  );
}

/** A plain message's words, what it quotes of earlier ones folded behind a press. */
function Plain({ text }: { text: string }) {
  const [quotes, setQuotes] = useState(false);
  const { own, quoted } = ownWords(text);
  return (
    <Stack gap={8}>
      <Markdown size="lg">{neutralised(quotes ? text : own)}</Markdown>
      {quoted && !quotes ? (
        <Stack direction="row">
          <Button
            title="Show quoted text"
            icon="ellipsis"
            variant="ghost"
            onPress={() => setQuotes(true)}
          />
        </Stack>
      ) : null}
    </Stack>
  );
}

/** A draft in the conversation, read whole to be answered with: the answer it already is. */
function DraftAnswer({
  account,
  summary,
  children,
}: {
  account: Account;
  summary: Summary;
  children: (draft: Message) => ReactNode;
}) {
  const read = useActionResult<{ message: Message }>("message", {
    account: account.id,
    id: summary.id,
  });
  const message = read.data?.message;
  if (!message)
    return read.error ? <Text tone="danger">{read.error}</Text> : <Spinner />;
  return <>{children(message)}</>;
}

/**
 * A conversation read whole, taking the page: its subject once, what was noted on it, its
 * messages oldest first, the earlier folded to a line each and the latest open; then Reply,
 * Reply all and Forward, which open the answer in their place, under it.
 */
export function Reading({
  account,
  conversation,
  reply,
  setReply,
  asked,
  onAsked,
  answer,
  focus,
  active,
  onSent,
  onGone,
  compose,
}: {
  account: Account;
  conversation: Conversation;
  /** The answer being written, kept while others are read; open while there. */
  reply: Draft | undefined;
  setReply: (draft: Draft | undefined) => void;
  /** An answer asked for by its keys or the bar: opened once the latest message is read. */
  asked: Answer | undefined;
  onAsked: () => void;
  answer: (how: Answer) => void;
  focus: number;
  active: boolean;
  onSent: () => void;
  onGone: () => void;
  compose: (draft: Draft, files?: Upload[]) => void;
}) {
  const actors = useActors();
  const compact = useCompact();
  const read = useActionResult<{ thread: Conversation }>("thread", {
    account: account.id,
    id: conversation.latest.id,
  });
  const reload = () => void read.reload();
  useEvent("changed", reload);
  useEvent("received", reload);
  const remove = useAction("delete");
  const messages = read.data?.thread.messages ?? conversation.messages;
  const shown = messages.filter((each) => !each.draft);
  const draft = messages.filter((each) => each.draft).at(-1);
  const last = shown.at(-1) ?? conversation.latest;
  const own = account.address;
  // The latest stays open, with what was not read yet; others open on a press.
  const [open, setOpen] = useState<Set<string>>(
    () =>
      new Set([
        last.id,
        ...conversation.messages
          .filter((each) => each.unread)
          .map((each) => each.id),
      ]),
  );
  useEffect(() => {
    setOpen((was) => (was.has(last.id) ? was : new Set([...was, last.id])));
  }, [last.id]);
  // The latest message read whole: what an answer answers.
  const [answered, setAnswered] = useState<Message>();
  useEffect(() => {
    if (!asked || !answered) return;
    const kept = reply?.text ?? "";
    setReply({ ...inlineReply(answered, asked, own), text: kept });
    onAsked();
    // Once per answer asked for, when the message is there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, answered]);
  // A reply on its way: shown in place until the conversation, read again, holds it.
  const [going, setGoing] = useState<{ text: string; went: boolean }>();
  const count = useRef(shown.length);
  useEffect(() => {
    if (going?.went && shown.length > count.current) setGoing(undefined);
    count.current = shown.length;
  }, [shown.length, going?.went]);

  const nameOf = (id: string) => actors.find((actor) => actor.id === id)?.name;
  const chips = conversationChips({ ...conversation, messages }, nameOf);
  const noted = [...messages].reverse().find((each) => each.note?.summary);
  const agent =
    draft?.agent?.did === "drafted"
      ? (nameOf(draft.agent.id) ?? "an agent")
      : undefined;
  const box = (answering: Draft, from: Message, isDraft: boolean) => (
    <ReplyBox
      account={account}
      message={from}
      draft={answering}
      setDraft={setReply}
      focus={focus}
      active={active}
      onSent={(text) => {
        setGoing({ text, went: false });
        onSent();
      }}
      onWent={(went) => {
        if (!went) return setGoing(undefined);
        setGoing((was) => was && { ...was, went: true });
        reload();
      }}
      onEdit={(files) => {
        compose(isDraft ? answering : outgoing(answering, from), files);
        setReply(undefined);
      }}
      onDiscard={() =>
        isDraft && draft
          ? tap(
              remove.run({ account: account.id, ids: [draft.id] }).then(onGone),
            )
          : setReply(undefined)
      }
      agent={isDraft ? agent : undefined}
    />
  );
  const buttons = (
    <Stack direction="row" gap={8}>
      {(
        [
          ["Reply", "reply", "r", "reply"],
          ["Reply all", "reply-all", "a", "reply_all"],
          ["Forward", "forward", "f", "forward"],
        ] as const
      ).map(([title, icon, key, how]) => (
        <Button
          key={how}
          title={title}
          icon={icon}
          shortcut={compact ? undefined : key}
          onPress={() => answer(how)}
        />
      ))}
    </Stack>
  );
  return (
    <Stack gap={20}>
      <Stack gap={10}>
        <Heading level={1}>{conversation.subject || "No subject"}</Heading>
        {chips.length ? (
          <Stack direction="row" gap={6} align="center">
            {chips.map(chip)}
          </Stack>
        ) : null}
      </Stack>
      {noted ? <NoteCard summary={noted} actors={actors} /> : null}
      {read.error ? <Text tone="danger">{read.error}</Text> : null}
      {runs(shown, (each) => open.has(each.id)).map((run) =>
        run.open ? (
          run.items.map((each) => (
            <Stack key={each.id} gap={20}>
              {each !== shown[0] ? <Divider /> : null}
              <Whole
                account={account}
                summary={each}
                last={each.id === last.id}
                onFold={() =>
                  setOpen((was) => {
                    const next = new Set(was);
                    next.delete(each.id);
                    return next;
                  })
                }
                onLoaded={each.id === last.id ? setAnswered : undefined}
              />
              {/* An earlier message's note, under it; the latest note is at the top. */}
              {each.note?.summary && each.id !== noted?.id ? (
                <NoteCard summary={each} actors={actors} />
              ) : null}
            </Stack>
          ))
        ) : (
          // Earlier messages folded, a line each: who, the start of their words, when.
          <List key={run.items[0]!.id} plain>
            {run.items.map((each) => (
              <Item
                key={each.id}
                layout="line"
                title={writer(each, own)}
                description={snippet(each.preview) || undefined}
                meta={when(each.date)}
                unread={each.unread}
                onPress={() => setOpen((was) => new Set([...was, each.id]))}
              />
            ))}
          </List>
        ),
      )}
      {going ? (
        <Stack gap={12}>
          <Divider />
          <Stack direction="row" gap={8} align="center">
            <Heading level={3}>me</Heading>
            <Text size="sm" tone="muted">
              {going.went ? "Sent" : "Sending…"}
            </Text>
          </Stack>
          <Markdown size="lg">{neutralised(going.text)}</Markdown>
        </Stack>
      ) : null}
      <Divider />
      {reply && answered ? (
        box(reply, answered, Boolean(reply.draft))
      ) : draft && !going ? (
        <DraftAnswer account={account} summary={draft}>
          {(message) =>
            answered ? (
              box(fromDraft(message), answered, true)
            ) : read.data && !shown.length ? (
              // A new message drafted: it answers nothing.
              box(fromDraft(message), message, true)
            ) : (
              <Spinner />
            )
          }
        </DraftAnswer>
      ) : (
        buttons
      )}
      {remove.error ? <Text tone="danger">{remove.error}</Text> : null}
    </Stack>
  );
}
