import { useEffect, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Heading,
  Html,
  Icon,
  IconButton,
  Input,
  List,
  ListItem,
  Markdown,
  Spinner,
  Stack,
  Text,
  useAction,
  useActionResult,
  useActors,
  useDownload,
  useShortcuts,
} from "@zerolux/ui";
import { Addresses, useSend, useSuggest } from "./composer";
import {
  addressList,
  chipsOf,
  composeOf,
  fromDraft,
  inlineReply,
  names,
  neutralised,
  outgoing,
  size,
  tap,
  who,
} from "./model";
import type {
  Account,
  Address,
  Attachment,
  Chip,
  Draft,
  Message,
  Summary,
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

/** "you" for the account's own address, else the name. */
const named = (address: Address, own: string) =>
  address.email.toLowerCase() === own.toLowerCase() ? "you" : who(address);

/** Who it went to and when, in one quiet line. */
function sentLine(message: Message, own: string) {
  const to = message.to.map((each) => named(each, own)).join(", ");
  const cc = message.cc.map((each) => named(each, own)).join(", ");
  const at = new Date(message.date).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return [to && `to ${to}`, cc && `cc ${cc}`, at].filter(Boolean).join(" · ");
}

/** What an agent or a person noted on a message: who, what they did, the gist, its chips. */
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

/**
 * The answer under a message: a reply written in place, or the draft the message is, an
 * agent's shown as theirs. Send waits a moment, with Undo; ⌘↵ sends.
 */
function ReplyBox({
  account,
  message,
  draft,
  setDraft,
  focus,
  active,
  onSent,
  onEdit,
  onDiscard,
  agent,
}: {
  account: Account;
  message: Message;
  draft: Draft;
  setDraft: (draft: Draft) => void;
  /** Raised to put the cursor in the text, as `r` does. */
  focus: number;
  /** Its keys work: nothing over it. */
  active: boolean;
  onSent: () => void;
  onEdit: () => void;
  /** For a draft: deleting it. */
  onDiscard?: () => void;
  /** For an agent's draft: the agent's name. */
  agent?: string;
}) {
  const send = useSend();
  const suggest = useSuggest();
  const [asked, setCopies] = useState(false);
  const copies = asked || Boolean(draft.cc);
  const set = (fields: Partial<Draft>) => setDraft({ ...draft, ...fields });
  const ready =
    Boolean(addressList(draft.to).length) && Boolean(draft.text.trim());
  const go = () => {
    if (!ready) return;
    const kept = draft;
    send(composeOf(outgoing(draft, message), []), () => setDraft(kept));
    setDraft({ ...draft, text: "" });
    onSent();
  };
  useShortcuts({ "mod+enter": go }, active);
  return (
    <Card>
      <Stack direction="row" gap={8} align="center">
        <Icon
          name={draft.draft ? "file-pen" : "reply"}
          tone="muted"
          size={14}
        />
        <Text size="sm" tone="muted">
          {draft.draft ? "Draft" : draft.reply_all ? "Reply all" : "Reply"}
        </Text>
        {agent ? (
          <Badge tone="agent" dot>
            {`Drafted by ${agent}`}
          </Badge>
        ) : null}
      </Stack>
      <Addresses
        label="To"
        value={draft.to}
        onChange={(to) => set({ to })}
        suggest={suggest}
      />
      {copies ? (
        <Addresses
          label="Cc"
          value={draft.cc}
          onChange={(cc) => set({ cc })}
          suggest={suggest}
        />
      ) : null}
      <Input
        key={focus}
        multiline
        autoFocus={focus > 0}
        value={draft.text}
        placeholder={`Reply to ${message.from ? who(message.from) : "them"}`}
        onChange={(text) => set({ text })}
      />
      <Stack direction="row" gap={6} align="center">
        <Button
          title="Send"
          variant="primary"
          shortcut="mod+enter"
          disabled={!ready}
          onPress={go}
        />
        {draft.draft ? (
          <Button title="Edit" variant="ghost" onPress={onEdit} />
        ) : null}
        {copies ? null : (
          <Button title="Cc" variant="ghost" onPress={() => setCopies(true)} />
        )}
        <Button
          title="Discard"
          variant="ghost"
          onPress={onDiscard ?? (() => set({ text: "" }))}
        />
        {account.address ? (
          <Text size="sm" tone="muted">
            {`from ${account.address}`}
          </Text>
        ) : null}
      </Stack>
    </Card>
  );
}

/** A message's files, each downloaded or kept in Storage. */
function Files({ account, message }: { account: Account; message: Message }) {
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
      <List>
        {message.attachments.map((attachment) => (
          <ListItem
            key={attachment.index}
            title={attachment.name}
            subtitle={
              kept.includes(attachment.index)
                ? `${size(attachment.size)} · Saved to Files`
                : size(attachment.size)
            }
            leading={<Icon name="paperclip" tone="muted" />}
            accessory={
              <IconButton
                icon="download"
                label={`Download ${attachment.name}`}
                onPress={() => void download.download(file(attachment))}
              />
            }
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
          />
        ))}
      </List>
      {download.error || keep.error ? (
        <Text tone="danger" size="sm">
          {download.error || keep.error}
        </Text>
      ) : null}
    </Stack>
  );
}

/**
 * A message read whole, as the reading pane shows it: its subject and people, what was noted
 * on it, its body as it was written, its files, and the answer under it.
 */
export function Reading({
  account,
  summary,
  reply,
  setReply,
  focus,
  active,
  onLoaded,
  onSent,
  onGone,
  compose,
}: {
  account: Account;
  summary: Summary;
  /** The answer being written, kept while other messages are read. */
  reply: Draft | undefined;
  setReply: (draft: Draft) => void;
  focus: number;
  active: boolean;
  /** The message, once read: what the pane's menu answers. */
  onLoaded: (message: Message) => void;
  onSent: () => void;
  onGone: () => void;
  compose: (draft: Draft) => void;
}) {
  const actors = useActors();
  const [images, setImages] = useState(false);
  const read = useActionResult<{ message: Message }>("message", {
    account: account.id,
    id: summary.id,
    ...(images ? { images: true } : {}),
  });
  const remove = useAction("delete");
  const message = read.data?.message;
  useEffect(() => {
    if (message) onLoaded(message);
    // Told once per message read, not on each new callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message]);
  const nameOf = (id: string) => actors.find((actor) => actor.id === id)?.name;
  const chips = chipsOf(summary, nameOf);
  const subject = (message ?? summary).subject || "No subject";
  const people = message
    ? [...(message.from ? [message.from] : []), ...message.cc]
    : summary.from
      ? [summary.from]
      : [];
  const own = account.address;
  const answer =
    reply ??
    (message
      ? message.draft
        ? fromDraft(message)
        : inlineReply(message, "reply", own)
      : undefined);
  const agent =
    summary.draft && summary.agent?.did === "drafted"
      ? (nameOf(summary.agent.id) ?? "an agent")
      : undefined;
  return (
    <Stack gap={16}>
      <Stack gap={8}>
        <Heading level={1}>{subject}</Heading>
        <Stack direction="row" gap={6} align="center">
          {people.map((each) => (
            <Avatar
              key={each.email}
              name={each.name || each.email}
              email={each.email}
              size="sm"
            />
          ))}
          <Text size="sm" tone="muted">
            {names(people)}
          </Text>
          {chips.map(chip)}
        </Stack>
      </Stack>
      <NoteCard summary={message?.note ? message : summary} actors={actors} />
      {!message ? (
        read.error ? (
          <Text tone="danger">{read.error}</Text>
        ) : (
          <Spinner />
        )
      ) : (
        <>
          <Stack gap={14}>
            <Stack direction="row" gap={10} align="start">
              {message.from ? (
                <Avatar
                  name={message.from.name || message.from.email}
                  email={message.from.email}
                />
              ) : null}
              <Stack gap={1}>
                <Stack direction="row" gap={8} align="center">
                  <Heading level={3}>
                    {message.from ? who(message.from) : "Unknown"}
                  </Heading>
                  {message.from?.name ? (
                    <Text size="sm" tone="muted" mono>
                      {message.from.email}
                    </Text>
                  ) : null}
                </Stack>
                <Text size="sm" tone="muted">
                  {sentLine(message, own)}
                </Text>
              </Stack>
            </Stack>
            {read.error ? <Text tone="danger">{read.error}</Text> : null}
            {message.html ? (
              <Html
                html={message.html}
                onAllowRemote={images ? undefined : () => setImages(true)}
              />
            ) : (
              <Markdown>{neutralised(message.text)}</Markdown>
            )}
            <Files account={account} message={message} />
          </Stack>
          {answer ? (
            <ReplyBox
              account={account}
              message={message}
              draft={answer}
              setDraft={setReply}
              focus={focus}
              active={active}
              onSent={onSent}
              onEdit={() => compose(answer)}
              onDiscard={
                message.draft
                  ? () =>
                      tap(
                        remove
                          .run({ account: account.id, ids: [message.id] })
                          .then(onGone),
                      )
                  : undefined
              }
              agent={agent}
            />
          ) : null}
          {remove.error ? <Text tone="danger">{remove.error}</Text> : null}
        </>
      )}
    </Stack>
  );
}
