import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import {
  Button,
  Divider,
  FileButton,
  Icon,
  IconButton,
  Input,
  List,
  ListItem,
  Select,
  Sheet,
  Stack,
  Text,
  TokenInput,
  useAction,
  useCompact,
  useShortcuts,
  useToast,
  useUpload,
} from "@zerolux/ui";
import type { PickedFile, Suggestion } from "@zerolux/ui";
import {
  addressList,
  addressed,
  holds,
  composeOf,
  queueId,
  size,
  suggestionsOf,
  tap,
} from "./model";
import type { Account, Address, Compose, Draft, Upload } from "./model";

/** How long a message waits, in seconds, before it goes: the time to Undo it. */
const DELAY = 10;

/** What the composer holds: the message, and the files uploaded with it. */
export interface Writing {
  draft: Draft;
  files: Upload[];
}

/** People the accounts write with, as an address field offers them while it is typed in. */
export function useSuggest() {
  const { run } = useAction("contacts");
  return useCallback(
    (query: string): Promise<Suggestion[]> =>
      run({ query, limit: 8 }).then(
        (result) =>
          suggestionsOf((result as { contacts: Address[] }).contacts ?? []),
        () => [],
      ),
    [run],
  );
}

/**
 * Sending with a moment to take it back: `send` waits before it goes, Undo stops it and
 * gives the message back to `restore`, as it gives it back when it could not go; `sent`
 * hears once it went.
 */
export function useSend() {
  const send = useAction("send");
  const cancel = useAction("cancel_send");
  const toast = useToast();
  return useCallback(
    (compose: Compose, restore: () => void, sent?: () => void) => {
      const queue = queueId();
      const subject = compose.subject?.trim() || undefined;
      toast({
        title: "Sending…",
        ...(subject ? { description: subject } : {}),
        action: {
          title: "Undo",
          onPress: () =>
            void cancel.run({ queued: queue }).catch((error: unknown) =>
              toast({
                title: "Could not undo",
                description: String((error as Error)?.message ?? error),
                tone: "danger",
              }),
            ),
        },
      });
      send.run({ ...compose, delay: DELAY, queue }).then(
        (result) => {
          if ((result as { cancelled?: boolean })?.cancelled) restore();
          else {
            toast({ title: "Sent", tone: "success" });
            sent?.();
          }
        },
        (error: unknown) => {
          restore();
          toast({
            title: "Not sent",
            description: String((error as Error)?.message ?? error),
            tone: "danger",
          });
        },
      );
    },
    [send.run, cancel.run, toast],
  );
}

/** An address field as chips, with the people the accounts write with offered. */
export function Addresses({
  label,
  value,
  onChange,
  suggest,
  autoFocus,
  plain,
  accessory,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  suggest: (query: string) => Promise<Suggestion[]>;
  autoFocus?: boolean;
  plain?: boolean;
  accessory?: ReactNode;
}) {
  return (
    <TokenInput
      label={label}
      addresses
      plain={plain}
      accessory={accessory}
      values={addressList(value)}
      onChange={(values) => onChange(values.join(", "))}
      suggest={suggest}
      autoFocus={autoFocus}
    />
  );
}

/** Each upload has a row of its own, so a long name cannot push Remove out of reach. */
export function Files({
  files,
  onRemove,
}: {
  files: Upload[];
  onRemove: (file: Upload) => void;
}) {
  if (!files.length) return null;
  return (
    <List plain>
      {files.map((file) => (
        <ListItem
          key={file.id}
          title={file.name}
          leading={<Icon name="paperclip" tone="muted" />}
          subtitle={size(file.size)}
          accessory={
            <IconButton
              icon="x"
              label={`Remove ${file.name}`}
              onPress={() => onRemove(file)}
            />
          }
        />
      ))}
    </List>
  );
}

const titleOf = (draft: Draft) =>
  draft.forward
    ? "Forward"
    : draft.draft
      ? "Draft"
      : draft.reply_to
        ? "Reply"
        : "New message";

/**
 * A message to write, in a window over the mailbox: new, forwarded, or a draft opened again.
 * Closed with words in it, it is kept as a draft.
 */
export function Composer({
  writing,
  accounts,
  onClose,
  onRestore,
}: {
  writing: Writing | undefined;
  accounts: Account[];
  onClose: () => void;
  /** The message back in the composer: not sent after all. */
  onRestore: (writing: Writing) => void;
}) {
  if (!writing) return null;
  return (
    <Form
      key={JSON.stringify(writing.draft)}
      writing={writing}
      accounts={accounts}
      onDone={onClose}
      onRestore={onRestore}
    />
  );
}

function Form({
  writing,
  accounts,
  onDone,
  onRestore,
}: {
  writing: Writing;
  accounts: Account[];
  onDone: () => void;
  onRestore: (writing: Writing) => void;
}) {
  const send = useSend();
  const toast = useToast();
  const compact = useCompact();
  const save = useAction("save_draft");
  const upload = useUpload("upload");
  const suggest = useSuggest();
  const [mail, setMail] = useState(writing.draft);
  const [cc, setCc] = useState(Boolean(mail.cc));
  const [bcc, setBcc] = useState(Boolean(mail.bcc));
  const [files, setFiles] = useState(writing.files);
  const set = (fields: Partial<Draft>) =>
    setMail((was) => ({ ...was, ...fields }));
  const attach = async (picked: PickedFile[]) => {
    for (const { file, name } of picked) {
      const done = (await upload
        .upload(file, name, { name })
        .catch(() => undefined)) as { upload: Upload } | undefined;
      if (done) setFiles((was) => [...was, done.upload]);
    }
  };
  const message = () =>
    composeOf(
      mail,
      files.map((file) => file.id),
    );
  const ready = addressed(mail) && !upload.busy;
  const go = () => {
    if (!ready) return;
    const kept = { draft: mail, files };
    send(message(), () => onRestore(kept));
    onDone();
  };
  const keep = () =>
    tap(
      save.run({ ...message() }).then(() => {
        toast({ title: "Draft saved" });
        onDone();
      }),
    );
  // Closed with something new written: kept as a draft, not lost.
  const changed =
    JSON.stringify(mail) !== JSON.stringify(writing.draft) ||
    files.length !== writing.files.length;
  const close = () => {
    if (changed && holds(mail, files)) keep();
    else onDone();
  };
  useShortcuts({ "mod+enter": go });
  const error = save.error || upload.error;
  const from = accounts.find((each) => each.id === mail.account);
  return (
    <Sheet
      open
      onClose={close}
      size={compact ? "default" : "large"}
      title={titleOf(mail)}
    >
      <Stack gap={0}>
        {accounts.length > 1 ? (
          <Select
            label="From"
            value={mail.account}
            options={accounts.map((account) => ({
              value: account.id,
              label: account.address
                ? `${account.name} <${account.address}>`
                : account.name,
            }))}
            onChange={(account) => set({ account })}
          />
        ) : null}
        <Addresses
          label="To"
          plain
          value={mail.to}
          onChange={(to) => set({ to })}
          suggest={suggest}
          autoFocus={!mail.to}
          accessory={
            <>
              {cc ? null : (
                <Button
                  title="Cc"
                  variant="ghost"
                  onPress={() => setCc(true)}
                />
              )}
              {bcc ? null : (
                <Button
                  title="Bcc"
                  variant="ghost"
                  onPress={() => setBcc(true)}
                />
              )}
            </>
          }
        />
        {cc ? (
          <Addresses
            label="Cc"
            plain
            value={mail.cc}
            onChange={(cc) => set({ cc })}
            suggest={suggest}
          />
        ) : null}
        {bcc ? (
          <Addresses
            label="Bcc"
            plain
            value={mail.bcc}
            onChange={(bcc) => set({ bcc })}
            suggest={suggest}
          />
        ) : null}
        <Input
          label="Subject"
          plain
          value={mail.subject}
          onChange={(subject) => set({ subject })}
        />
        <Input
          multiline
          plain
          fill={!compact}
          lines={compact ? 8 : undefined}
          value={mail.text}
          placeholder="Write a message"
          onChange={(text) => set({ text })}
          autoFocus={Boolean(mail.to)}
        />
      </Stack>
      <Stack gap={10}>
        <Files
          files={files}
          onRemove={(file) =>
            setFiles((was) => was.filter((each) => each !== file))
          }
        />
        {error ? <Text tone="danger">{error}</Text> : null}
        <Divider />
        <Stack direction="row" justify="between" align="center">
          <Stack direction="row" gap={6} align="center">
            <Button
              title="Send"
              icon="send"
              variant="primary"
              shortcut={compact ? undefined : "mod+enter"}
              disabled={!ready || save.busy}
              onPress={go}
            />
            <FileButton
              title="Attach"
              variant="ghost"
              multiple
              busy={upload.busy}
              onFiles={(picked) => void attach(picked)}
            />
          </Stack>
          <Stack direction="row" gap={4} align="center">
            {from?.address && accounts.length === 1 && !compact ? (
              <Text size="sm" tone="muted">
                {`from ${from.address}`}
              </Text>
            ) : null}
            <IconButton
              icon="file-down"
              label="Save draft"
              disabled={upload.busy || save.busy}
              onPress={keep}
            />
            <IconButton icon="trash-2" label="Discard" onPress={onDone} />
          </Stack>
        </Stack>
      </Stack>
    </Sheet>
  );
}
