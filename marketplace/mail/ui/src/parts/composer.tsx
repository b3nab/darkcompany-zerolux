import { useCallback, useState } from "react";
import {
  Button,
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
  useShortcuts,
  useToast,
  useUpload,
} from "@zerolux/ui";
import type { PickedFile, Suggestion } from "@zerolux/ui";
import {
  addressList,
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
 * gives the message back to `restore`, as it gives it back when it could not go.
 */
export function useSend() {
  const send = useAction("send");
  const cancel = useAction("cancel_send");
  const toast = useToast();
  return useCallback(
    (compose: Compose, restore: () => void) => {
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
          else toast({ title: "Sent", tone: "success" });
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
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  suggest: (query: string) => Promise<Suggestion[]>;
  autoFocus?: boolean;
}) {
  return (
    <TokenInput
      label={label}
      addresses
      values={addressList(value)}
      onChange={(values) => onChange(values.join(", "))}
      suggest={suggest}
      autoFocus={autoFocus}
    />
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

/** A message to write: new, forwarded, or a draft opened again. */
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
  return (
    <Sheet
      open={writing !== undefined}
      onClose={onClose}
      title={writing ? titleOf(writing.draft) : undefined}
    >
      {writing ? (
        <Form
          writing={writing}
          accounts={accounts}
          onDone={onClose}
          onRestore={onRestore}
        />
      ) : null}
    </Sheet>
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
  const save = useAction("save_draft");
  const upload = useUpload("upload");
  const suggest = useSuggest();
  const [mail, setMail] = useState(writing.draft);
  const [copies, setCopies] = useState(Boolean(mail.cc || mail.bcc));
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
  const ready = Boolean(addressList(mail.to).length) && !upload.busy;
  const go = () => {
    if (!ready) return;
    const kept = { draft: mail, files };
    send(message(), () => onRestore(kept));
    onDone();
  };
  useShortcuts({ "mod+enter": go });
  const error = save.error || upload.error;
  return (
    <Stack gap={12}>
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
        value={mail.to}
        onChange={(to) => set({ to })}
        suggest={suggest}
        autoFocus={!mail.to}
      />
      {copies ? (
        <>
          <Addresses
            label="Cc"
            value={mail.cc}
            onChange={(cc) => set({ cc })}
            suggest={suggest}
          />
          <Addresses
            label="Bcc"
            value={mail.bcc}
            onChange={(bcc) => set({ bcc })}
            suggest={suggest}
          />
        </>
      ) : (
        <Stack align="start">
          <Button
            title="Cc/Bcc"
            variant="ghost"
            onPress={() => setCopies(true)}
          />
        </Stack>
      )}
      <Input
        label="Subject"
        value={mail.subject}
        onChange={(subject) => set({ subject })}
      />
      <Input
        multiline
        value={mail.text}
        placeholder="Write a message"
        onChange={(text) => set({ text })}
        autoFocus={Boolean(mail.to)}
      />
      {files.length ? (
        <List>
          {files.map((file) => (
            <ListItem
              key={file.id}
              title={file.name}
              subtitle={size(file.size)}
              leading={<Icon name="paperclip" tone="muted" />}
              accessory={
                <IconButton
                  icon="x"
                  label={`Remove ${file.name}`}
                  onPress={() =>
                    setFiles((was) => was.filter((each) => each !== file))
                  }
                />
              }
            />
          ))}
        </List>
      ) : null}
      {error ? <Text tone="danger">{error}</Text> : null}
      <Stack direction="row" gap={8} align="center">
        <Button
          title="Send"
          variant="primary"
          shortcut="mod+enter"
          disabled={!ready || save.busy}
          onPress={go}
        />
        <FileButton
          title="Attach"
          variant="secondary"
          multiple
          busy={upload.busy}
          onFiles={(picked) => void attach(picked)}
        />
        <Button
          title="Save draft"
          variant="secondary"
          busy={save.busy}
          disabled={upload.busy}
          onPress={() => tap(save.run({ ...message() }).then(onDone))}
        />
        <Button title="Discard" variant="ghost" onPress={onDone} />
      </Stack>
    </Stack>
  );
}
