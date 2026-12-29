import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Avatar,
  Badge,
  Button,
  Heading,
  Icon,
  IconButton,
  Input,
  List,
  ListItem,
  Markdown,
  Select,
  Sheet,
  Spinner,
  Stack,
  Switch,
  Tabs,
  Text,
  useAction,
  useActionResult,
  useActors,
  useCopy,
  useOpen,
} from "@zerolux/ui";
import type { MenuEntry } from "@zerolux/ui";
import {
  accountName,
  accountState,
  audienceOf,
  calendarLine,
  changedConfig,
  failedStep,
  isAddress,
  providers,
  securities,
  securityFields,
  serverField,
  serverFields,
  serverLine,
  sharingOf,
  stepBefore,
  stepNames,
  stepsOf,
  usualPorts,
  withAudience,
  withMember,
} from "./model";
import type {
  Account,
  AgentRights,
  Audience,
  Discovery,
  Kind,
  Provider,
  Sharing,
  Step,
} from "./model";

/** Where an account's settings open. */
type SettingsTab = "account" | "servers" | "sharing";

/** What a sheet about accounts asks; adding may start at a provider, settings at a tab. */
export type AccountAsk =
  | { kind: "add"; provider?: Provider["id"] }
  | { kind: "change"; account: Account; tab?: SettingsTab }
  | { kind: "remove" | "check"; account: Account };

type Values = Record<string, string>;

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** What can be done with an account; Compose where mail is written. */
export const accountMenu = (
  account: Account,
  ask: (ask: AccountAsk) => void,
  compose?: () => void,
): MenuEntry[] => [
  ...(compose
    ? [{ title: "Compose", icon: "square-pen", onPress: compose }]
    : []),
  {
    title: "Settings",
    icon: "settings",
    onPress: () => ask({ kind: "change", account }),
  },
  {
    title: "Check connection",
    icon: "plug",
    onPress: () => ask({ kind: "check", account }),
  },
  ...(account.mine
    ? [
        { divider: true as const },
        {
          title: "Remove",
          icon: "trash-2",
          tone: "danger" as const,
          onPress: () => ask({ kind: "remove", account }),
        },
      ]
    : []),
];

/** What keeps an account from working, with the way to fix it for its owner. */
export function AccountProblem({
  account,
  ask,
}: {
  account: Account;
  ask: (ask: AccountAsk) => void;
}) {
  const problem = accountState(account);
  if (!problem) return null;
  return (
    <Stack gap={8}>
      {account.signed_in ? (
        <Text tone="danger" size="sm">
          {problem}
        </Text>
      ) : (
        <Stack direction="row" align="start">
          <Badge tone="danger" dot>
            {problem}
          </Badge>
        </Stack>
      )}
      {account.mine ? (
        <Button
          title={account.signed_in ? "Settings" : "Sign in again"}
          onPress={() => ask({ kind: "change", account })}
        />
      ) : null}
    </Stack>
  );
}

/** Fields under their name, aligned with those outside any group. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap={10}>
      <Heading level={3}>{title}</Heading>
      {children}
    </Stack>
  );
}

/** Where an account can come from, each a row to start with. */
function ProviderList({
  onChoose,
}: {
  onChoose: (provider: Provider) => void;
}) {
  return (
    <List plain>
      {providers.map((each) => (
        <ListItem
          key={each.id}
          title={each.title}
          subtitle={each.subtitle}
          leading={<Icon name={each.icon} tone="muted" />}
          onPress={() => onChoose(each)}
        />
      ))}
    </List>
  );
}

/** The servers found, a row for each. */
function ServerSummary({
  values,
  calendar,
}: {
  values: Values;
  calendar: boolean;
}) {
  return (
    <List plain>
      <ListItem
        title="Incoming mail"
        subtitle={serverLine(values, "imap")}
        leading={<Icon name="inbox" tone="muted" />}
      />
      <ListItem
        title="Outgoing mail"
        subtitle={serverLine(values, "smtp")}
        leading={<Icon name="send" tone="muted" />}
      />
      <ListItem
        title="Calendars"
        subtitle={calendarLine(values, calendar) || "Not available"}
        leading={<Icon name="calendar-days" tone="muted" />}
      />
    </List>
  );
}

/**
 * A mail server's three groups: incoming and outgoing mail, each a server (`host` or
 * `host:port`) and its security, and calendars.
 */
function Servers({
  values,
  update,
  calendar,
  locked,
  onSubmit,
}: {
  values: Values;
  update: (fields: Values) => void;
  calendar: boolean;
  locked: boolean;
  onSubmit?: () => void;
}) {
  const server = (kind: "imap" | "smtp") => (
    <>
      <Input
        label="Server"
        value={serverField(values, kind)}
        placeholder={
          kind === "smtp" && values.imap_host
            ? values.imap_host
            : "mail.example.com"
        }
        disabled={locked}
        onChange={(text) => update(serverFields(kind, text))}
        onSubmit={onSubmit}
      />
      <Select
        label="Security"
        value={values[`${kind}_security`] || "tls"}
        options={securities(kind)}
        disabled={locked}
        onChange={(security) => update(securityFields(values, kind, security))}
      />
    </>
  );
  return (
    <Stack gap={16}>
      <Group title="Incoming mail">
        {server("imap")}
        <Input
          label="User name"
          value={values.username ?? ""}
          placeholder={values.address || "you@example.com"}
          disabled={locked}
          onChange={(username) => update({ username })}
          onSubmit={onSubmit}
        />
      </Group>
      <Group title="Outgoing mail">{server("smtp")}</Group>
      {calendar ? (
        <Group title="Calendars">
          <Input
            label="Address"
            value={values.caldav_url ?? ""}
            placeholder={`https://${values.imap_host || "mail.example.com"}`}
            disabled={locked}
            onChange={(caldav_url) => update({ caldav_url })}
            onSubmit={onSubmit}
          />
        </Group>
      ) : null}
    </Stack>
  );
}

const mailRights: { value: AgentRights["mail"]; label: string }[] = [
  { value: "read", label: "Read mail" },
  { value: "draft", label: "Read and write drafts" },
  { value: "send", label: "Read and send" },
];

const calendarRights: { value: AgentRights["calendar"]; label: string }[] = [
  { value: "read", label: "Read events" },
  { value: "write", label: "Add and change events" },
];

const audiences: { value: Audience; label: string }[] = [
  { value: "me", label: "Only me" },
  { value: "everyone", label: "Everyone in the workspace" },
  { value: "chosen", label: "Me and people I choose" },
];

/**
 * What an account is used for, who uses it, and what agents may do with it. Those chosen are
 * listed and added one by one, so the sheet stays short in a large workspace.
 */
function SharingFields({
  owner,
  sharing,
  set,
  calendar,
  locked,
}: {
  owner?: string;
  sharing: Sharing;
  set: (sharing: Sharing) => void;
  /** Whether its calendars can be used at all. */
  calendar: boolean;
  locked: boolean;
}) {
  const actors = useActors().filter((actor) => actor.id !== owner);
  const [audience, setAudience] = useState(audienceOf(sharing));
  const chosen = actors.filter((actor) => sharing.members.includes(actor.id));
  const rest = actors.filter((actor) => !sharing.members.includes(actor.id));
  // Those told of new mail are those who may read it.
  const agents = (audience === "everyone" ? actors : chosen).filter(
    (actor) => actor.kind === "agent",
  );
  const rights = (given: Partial<AgentRights>) =>
    set({ ...sharing, agents: { ...sharing.agents, ...given } });
  const used = sharing.mail || (calendar && sharing.calendar);
  return (
    <Stack gap={16}>
      <Group title="Use for">
        <Switch
          label="Mail"
          value={sharing.mail}
          disabled={locked}
          onChange={(mail) => set({ ...sharing, mail })}
        />
        <Switch
          label={calendar ? "Calendars" : "Calendars (not available)"}
          value={calendar && sharing.calendar}
          disabled={locked || !calendar}
          onChange={(on) => set({ ...sharing, calendar: on })}
        />
      </Group>
      <Stack gap={10}>
        <Select
          label="Who can use it"
          value={audience}
          options={audiences}
          disabled={locked}
          onChange={(value) => {
            const picked = value as Audience;
            setAudience(picked);
            set(withAudience(sharing, picked));
          }}
        />
        {audience === "chosen" && chosen.length ? (
          <List plain>
            {chosen.map((actor) => (
              <ListItem
                key={actor.id}
                title={actor.name}
                subtitle={actor.kind === "agent" ? "Agent" : "Person"}
                leading={<Avatar actorId={actor.id} size="sm" />}
                accessory={
                  locked ? undefined : (
                    <IconButton
                      icon="x"
                      label={`Remove ${actor.name}`}
                      onPress={() => set(withMember(sharing, actor.id, false))}
                    />
                  )
                }
              />
            ))}
          </List>
        ) : null}
        {audience === "chosen" && !locked ? (
          rest.length ? (
            <Select
              value=""
              placeholder="Add a person or agent"
              options={rest.map((actor) => ({
                value: actor.id,
                label: actor.name,
              }))}
              onChange={(id) => id && set(withMember(sharing, id, true))}
            />
          ) : chosen.length ? null : (
            <Text tone="muted" size="sm">
              No one else in the workspace
            </Text>
          )
        ) : null}
      </Stack>
      {used && (audience === "everyone" || agents.length) ? (
        <Group title="What agents may do">
          {sharing.mail ? (
            <Select
              label="Mail"
              value={sharing.agents.mail}
              options={mailRights}
              disabled={locked}
              onChange={(mail) => rights({ mail: mail as AgentRights["mail"] })}
            />
          ) : null}
          {calendar && sharing.calendar ? (
            <Select
              label="Calendars"
              value={sharing.agents.calendar}
              options={calendarRights}
              disabled={locked}
              onChange={(on) =>
                rights({ calendar: on as AgentRights["calendar"] })
              }
            />
          ) : null}
          {sharing.mail && agents.length ? (
            <Select
              label="Notify of new mail"
              value={sharing.notify ?? ""}
              options={[
                { value: "", label: "No one" },
                ...agents.map((agent) => ({
                  value: agent.id,
                  label: agent.name,
                })),
              ]}
              disabled={locked}
              onChange={(notify) => set({ ...sharing, notify: notify || null })}
            />
          ) : null}
        </Group>
      ) : null}
    </Stack>
  );
}

/** Google's sign-in needs the person's own Google app: how to make one. */
const googleHowTo = `1. In [Google Cloud](https://console.cloud.google.com/apis/credentials), create an OAuth client of the *Web application* type, with the redirect URI below under *Authorized redirect URIs*.
2. Enable the **Gmail API** and the **Google Calendar API** for its project.
3. Paste its client ID and secret here.`;

/** How to make the Google app, with the redirect URI it must allow, ready to copy. */
function GoogleHowTo() {
  const kinds = useActionResult<{ kinds: Kind[] }>("kinds", {});
  const copy = useCopy();
  const [copied, setCopied] = useState(false);
  const uri = kinds.data?.kinds.find(
    (each) => each.kind === "google",
  )?.redirect_uri;
  return (
    <Stack gap={10}>
      <Markdown>{googleHowTo}</Markdown>
      {kinds.loading && !kinds.data ? (
        <Spinner size="sm" />
      ) : kinds.error ? (
        <Text tone="danger" size="sm">
          {kinds.error}
        </Text>
      ) : uri ? (
        <Stack gap={8}>
          <Input
            label="Redirect URI"
            value={uri}
            disabled
            onChange={() => undefined}
          />
          <Button
            title={copied ? "Copied" : "Copy"}
            onPress={() => void copy(uri).then(() => setCopied(true))}
          />
        </Stack>
      ) : uri === null ? (
        <Text tone="warning" size="sm">
          Google signs in only when ZeroLux is opened on this computer or over
          HTTPS.
        </Text>
      ) : null}
    </Stack>
  );
}

/** After an account is kept: the browser opens where the person signs in, if they must. */
function useSignIn() {
  const open = useOpen();
  const [url, setUrl] = useState("");
  const signedIn = async (result: unknown) => {
    const url = (result as { sign_in?: { url?: string } | null }).sign_in?.url;
    if (!url) return true;
    await open(url);
    setUrl(url);
    return false;
  };
  return { url, signedIn };
}

/** While the person signs in with Google in the browser, which can be opened again. */
function Waiting({ url, done }: { url: string; done: () => void }) {
  const open = useOpen();
  return (
    <Stack gap={14}>
      <Stack direction="row" gap={8} align="center">
        <Spinner size="sm" />
        <Text>Waiting for Google sign-in</Text>
      </Stack>
      <Stack direction="row" gap={8}>
        <Button title="Done" variant="primary" onPress={done} />
        <Button
          title="Open again"
          variant="ghost"
          onPress={() => void open(url)}
        />
      </Stack>
    </Stack>
  );
}

/**
 * Adding an account in steps: its provider; signing in, the servers looked for as soon as the
 * address is whole; for a server of the person's own, the servers found; then who uses it and
 * what agents may do. Enter goes on from any field.
 */
function AddAccount({
  start,
  close,
  done,
}: {
  start?: Provider["id"];
  close: () => void;
  done: () => void;
}) {
  const discover = useAction("discover");
  const add = useAction("add_account");
  const open = useOpen();
  const { url, signedIn } = useSignIn();
  const [provider, setProvider] = useState(
    providers.find((each) => each.id === start),
  );
  const [at, setAt] = useState<Step>(start ? "sign_in" : "provider");
  const [values, setValues] = useState<Values>({});
  // What was found, with the address it was found for.
  const [found, setFound] = useState<Discovery & { address: string }>();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [sharing, setSharing] = useState(sharingOf());
  const [failed, setFailed] = useState("");
  // The address looked for last: an earlier look that answers later is dropped.
  const asked = useRef("");
  // The look running, waited for by Continue rather than asked again.
  const running = useRef<Promise<Discovery | undefined>>(undefined);
  const [going, setGoing] = useState(false);
  const steps = stepsOf(provider?.id);
  const google = provider?.id === "google";
  const address = (values.address ?? "").trim();
  const known = found?.address === address ? found : undefined;
  const calendar = known ? known.calendar : true;
  const update = (fields: Values) =>
    setValues((was) => ({ ...was, ...fields }));

  /** The servers of the address typed; the person's own fields stay as typed. */
  const look = (preset = provider?.preset ?? undefined) =>
    (running.current = asking(preset));
  const asking = async (preset?: string) => {
    asked.current = address;
    setFailed("");
    try {
      const result = (await discover.run({
        address,
        ...(preset ? { provider: preset } : {}),
      })) as Discovery;
      if (asked.current !== address) return undefined;
      setFound({ ...result, address });
      setValues((was) => ({
        ...usualPorts(result.config),
        address: was.address ?? "",
        password: was.password ?? "",
        sender: was.sender ?? "",
      }));
      setEditing(!result.found);
      setSharing((was) => ({ ...was, calendar: result.calendar }));
      return result;
    } catch (error) {
      if (asked.current === address) setFailed(message(error));
      return undefined;
    }
  };
  // Looked for while the password is typed, so its hint shows before it is needed.
  const lookLater = useRef(look);
  lookLater.current = look;
  useEffect(() => {
    if (at !== "sign_in" || google || !isAddress(address)) return;
    if (asked.current === address) return;
    const timer = setTimeout(() => void lookLater.current(), 500);
    return () => clearTimeout(timer);
  }, [at, google, address]);

  if (url) return <Waiting url={url} done={() => (close(), done())} />;

  const choose = (each: Provider) => {
    setProvider(each);
    setFound(undefined);
    asked.current = "";
    setFailed("");
    setAt("sign_in");
  };
  const forward = () => {
    setFailed("");
    setAt(steps[steps.indexOf(at) + 1] ?? at);
  };
  const back = () => {
    setFailed("");
    setAt(stepBefore(steps, at));
  };
  /**
   * On from signing in once the servers are known, waiting for a look already running; a
   * hint just found is read first.
   */
  const signedInNext = async () => {
    if (known) return forward();
    setGoing(true);
    const result = await (discover.busy && asked.current === address
      ? running.current
      : look());
    setGoing(false);
    if (result && result.kind !== "google" && !result.hint) forward();
  };
  const config = () =>
    google
      ? {
          client_id: values.client_id ?? "",
          client_secret: values.client_secret ?? "",
          sender: values.sender ?? "",
        }
      : Object.fromEntries(
          Object.entries(values).filter(([, value]) => value.trim()),
        );
  const submit = () => {
    setFailed("");
    add
      .run({
        name: name.trim() || accountName(provider, address),
        kind: google ? "google" : "imap",
        config: config(),
        ...sharing,
        calendar: calendar && sharing.calendar,
      })
      .then(signedIn)
      .then(
        (finished) => finished && (close(), done()),
        (error: unknown) => {
          const said = message(error);
          setFailed(said);
          // Back where it can be fixed: the password, or the servers, open.
          const to = failedStep(said);
          if (to && steps.includes(to)) {
            setAt(to);
            if (to === "servers") setEditing(true);
          }
        },
      );
  };

  const primary =
    at === "sign_in" && google
      ? {
          title: "Continue",
          busy: false,
          ready: Boolean(
            values.client_id?.trim() && values.client_secret?.trim(),
          ),
          run: forward,
        }
      : at === "sign_in"
        ? {
            title: "Continue",
            busy: going,
            ready:
              isAddress(address) &&
              Boolean(values.password) &&
              known?.kind !== "google",
            run: () => void signedInNext(),
          }
        : at === "servers"
          ? {
              title: "Continue",
              busy: false,
              ready: Boolean(values.imap_host?.trim()),
              run: forward,
            }
          : {
              title: google ? "Sign in with Google" : "Add account",
              busy: add.busy,
              ready: true,
              run: submit,
            };
  const go = () => {
    if (primary.ready && !primary.busy) primary.run();
  };

  const senderName = (
    <Input
      label="Sender name"
      value={values.sender ?? ""}
      onChange={(sender) => update({ sender })}
      onSubmit={go}
    />
  );
  const body =
    at === "provider" ? (
      <ProviderList onChoose={choose} />
    ) : at === "sign_in" && google ? (
      <Stack gap={12}>
        <GoogleHowTo />
        <Input
          label="Client ID"
          value={values.client_id ?? ""}
          placeholder="1234-abc.apps.googleusercontent.com"
          autoFocus
          onChange={(client_id) => update({ client_id })}
          onSubmit={go}
        />
        <Input
          label="Client secret"
          value={values.client_secret ?? ""}
          secure
          onChange={(client_secret) => update({ client_secret })}
          onSubmit={go}
        />
        {senderName}
      </Stack>
    ) : at === "sign_in" ? (
      <Stack gap={12}>
        <Input
          label="Email"
          value={values.address ?? ""}
          placeholder="you@example.com"
          autoFocus
          onChange={(address) => update({ address })}
          onSubmit={go}
        />
        <Input
          label={known?.password_url ? "App password" : "Password"}
          value={values.password ?? ""}
          secure
          onChange={(password) => update({ password })}
          onSubmit={go}
        />
        {known?.hint ? (
          <Stack gap={4}>
            <Text tone="muted" size="sm">
              {known.hint}
            </Text>
            {known.password_url ? (
              <Button
                title="Get an app password"
                variant="ghost"
                onPress={() => void open(known.password_url!)}
              />
            ) : null}
          </Stack>
        ) : null}
        {known?.kind === "google" ? (
          <Group title="Google address">
            <Text tone="muted" size="sm">
              An app password gives mail only, without calendars.
            </Text>
            <Stack gap={8}>
              <Button
                title="Sign in with Google"
                variant="primary"
                onPress={() =>
                  choose(providers.find((each) => each.id === "google")!)
                }
              />
              <Button
                title="Use an app password"
                busy={discover.busy}
                onPress={() => void look("gmail")}
              />
            </Stack>
          </Group>
        ) : null}
        {senderName}
      </Stack>
    ) : at === "servers" ? (
      known?.found && !editing ? (
        <Stack gap={10}>
          <ServerSummary values={values} calendar={calendar} />
          <Button
            title="Edit servers"
            variant="ghost"
            onPress={() => setEditing(true)}
          />
        </Stack>
      ) : (
        <Stack gap={12}>
          {known && !known.found ? (
            <Text tone="muted" size="sm">
              No servers found for this address
            </Text>
          ) : null}
          <Servers
            values={values}
            update={update}
            calendar={calendar && sharing.calendar}
            locked={false}
            onSubmit={go}
          />
        </Stack>
      )
    ) : (
      <Stack gap={16}>
        <Input
          label="Account name"
          value={name}
          placeholder={accountName(provider, address)}
          autoFocus
          onChange={setName}
          onSubmit={go}
        />
        <SharingFields
          sharing={sharing}
          set={setSharing}
          calendar={calendar}
          locked={false}
        />
      </Stack>
    );

  return (
    <Stack gap={16}>
      {at !== "provider" ? (
        <Text tone="muted" size="sm">
          {`${provider?.title ?? ""} · ${stepNames[at]} · ${steps.indexOf(at) + 1} of ${steps.length}`}
        </Text>
      ) : null}
      {body}
      {at === "sign_in" && discover.busy ? (
        <Text tone="muted" size="sm">
          Looking for your servers…
        </Text>
      ) : null}
      {failed ? <Text tone="danger">{failed}</Text> : null}
      {at !== "provider" ? (
        <Stack direction="row" gap={8}>
          <Button
            title={primary.title}
            variant="primary"
            busy={primary.busy}
            disabled={!primary.ready}
            onPress={go}
          />
          <Button title="Back" variant="ghost" onPress={back} />
        </Stack>
      ) : null}
    </Stack>
  );
}

/**
 * An account's settings in tabs: the account, its servers, who uses it. Only its owner
 * changes them; the others read them, without its secrets.
 */
function AccountSettings({
  account,
  tab: first = "account",
  close,
  done,
}: {
  account: Account;
  tab?: SettingsTab;
  close: () => void;
  done: () => void;
}) {
  const change = useAction("change_account");
  const signIn = useAction("sign_in");
  const { url, signedIn } = useSignIn();
  const owner = useActors().find((actor) => actor.id === account.owner);
  const google = account.kind === "google";
  const [before] = useState(() =>
    usualPorts(
      Object.fromEntries(
        Object.entries(account.config).map(([key, value]) => [
          key,
          String(value ?? ""),
        ]),
      ),
    ),
  );
  const [tab, setTab] = useState<string>(
    google && first === "servers" ? "account" : first,
  );
  const [name, setName] = useState(account.name);
  const [values, setValues] = useState<Values>(before);
  const [sharing, setSharing] = useState(() => sharingOf(account));
  const [failed, setFailed] = useState("");
  const locked = !account.mine;
  const update = (fields: Values) =>
    setValues((was) => ({ ...was, ...fields }));
  if (url) return <Waiting url={url} done={() => (close(), done())} />;

  const run = (work: () => Promise<unknown>) => {
    setFailed("");
    work()
      .then(signedIn)
      .then(
        (finished) => finished && (close(), done()),
        (error: unknown) => {
          const said = message(error);
          setFailed(said);
          const to = failedStep(said);
          if (to === "sign_in") setTab("account");
          else if (to === "servers" && !google) setTab("servers");
        },
      );
  };
  const config = changedConfig(before, values, ["password", "client_secret"]);
  const changed =
    name.trim() !== account.name ||
    Object.keys(config).length > 0 ||
    JSON.stringify(sharing) !== JSON.stringify(sharingOf(account));
  const ready = !locked && Boolean(name.trim()) && changed && !change.busy;
  const save = () => {
    if (!ready) return;
    run(() =>
      change.run({
        id: account.id,
        name: name.trim(),
        ...(Object.keys(config).length ? { config } : {}),
        ...sharing,
      }),
    );
  };

  const tabs = [
    { value: "account", label: "Account" },
    ...(google ? [] : [{ value: "servers", label: "Servers" }]),
    { value: "sharing", label: "Sharing" },
  ];
  return (
    <Stack gap={16}>
      <Tabs items={tabs} value={tab} onChange={setTab} />
      {locked ? (
        <Text tone="muted" size="sm">
          {owner ? `Added by ${owner.name}` : "Read only"}
        </Text>
      ) : null}
      {tab === "account" ? (
        <Stack gap={12}>
          <Input
            label="Account name"
            value={name}
            disabled={locked}
            onChange={setName}
            onSubmit={save}
          />
          <Input
            label="Sender name"
            value={values.sender ?? ""}
            disabled={locked}
            onChange={(sender) => update({ sender })}
            onSubmit={save}
          />
          {google ? (
            <>
              {account.address ? (
                <Input
                  label="Email"
                  value={account.address}
                  disabled
                  onChange={() => undefined}
                />
              ) : null}
              {locked ? null : (
                <>
                  <Input
                    label="Client ID"
                    value={values.client_id ?? ""}
                    onChange={(client_id) => update({ client_id })}
                    onSubmit={save}
                  />
                  <Input
                    label="Client secret"
                    value={values.client_secret ?? ""}
                    secure
                    placeholder="Unchanged"
                    onChange={(client_secret) => update({ client_secret })}
                    onSubmit={save}
                  />
                  <Button
                    title="Sign in with Google again"
                    busy={signIn.busy}
                    onPress={() => run(() => signIn.run({ id: account.id }))}
                  />
                </>
              )}
            </>
          ) : (
            <>
              <Input
                label="Email"
                value={values.address ?? ""}
                disabled={locked}
                onChange={(address) => update({ address })}
                onSubmit={save}
              />
              {locked ? null : (
                <Input
                  label="Password"
                  value={values.password ?? ""}
                  secure
                  placeholder="Unchanged"
                  onChange={(password) => update({ password })}
                  onSubmit={save}
                />
              )}
            </>
          )}
        </Stack>
      ) : tab === "servers" ? (
        <Servers
          values={values}
          update={update}
          calendar={sharing.calendar}
          locked={locked}
          onSubmit={save}
        />
      ) : (
        <SharingFields
          owner={account.owner}
          sharing={sharing}
          set={setSharing}
          calendar
          locked={locked}
        />
      )}
      {failed ? <Text tone="danger">{failed}</Text> : null}
      {locked ? null : (
        <Button
          title="Save"
          variant="primary"
          busy={change.busy}
          disabled={!ready}
          onPress={save}
        />
      )}
    </Stack>
  );
}

/** Whether an account's mail and calendars answer, read as the sheet opens. */
function Check({
  account,
  onSettings,
}: {
  account: Account;
  onSettings: () => void;
}) {
  const check = useActionResult<{
    mail: string | null;
    calendar: string | null;
  }>("check_account", { id: account.id });
  const parts = [
    { label: "Mail", on: account.mail, error: check.data?.mail },
    { label: "Calendars", on: account.calendar, error: check.data?.calendar },
  ].filter((part) => part.on);
  const failing = Boolean(check.error || parts.some((part) => part.error));
  return (
    <Stack gap={14}>
      {check.loading ? (
        <Stack direction="row" gap={8} align="center">
          <Spinner size="sm" />
          <Text tone="muted">Reaching the servers…</Text>
        </Stack>
      ) : check.error ? (
        <Text tone="danger">{check.error}</Text>
      ) : (
        <List plain>
          {parts.map((part) => (
            <ListItem
              key={part.label}
              title={part.label}
              subtitle={part.error ?? "Works"}
              leading={
                <Icon
                  name={part.error ? "circle-x" : "circle-check"}
                  tone={part.error ? "danger" : "success"}
                />
              }
            />
          ))}
        </List>
      )}
      <Stack direction="row" gap={8}>
        <Button
          title="Check again"
          disabled={check.loading}
          onPress={() => void check.reload()}
        />
        {failing && !check.loading && account.mine ? (
          <Button title="Settings" variant="ghost" onPress={onSettings} />
        ) : null}
      </Stack>
    </Stack>
  );
}

/** Adding an account, changing one, checking it, or removing it. */
export function AccountSheet({
  ask,
  close,
  done,
  onAsk,
}: {
  ask: AccountAsk | undefined;
  close: () => void;
  done: () => void;
  /** Another sheet in its place, as a check's way to the settings. */
  onAsk: (ask: AccountAsk) => void;
}) {
  const remove = useAction("remove_account");
  if (!ask) return null;
  if (ask.kind === "add")
    return (
      <Sheet open onClose={close} title="Add account">
        <AddAccount start={ask.provider} close={close} done={done} />
      </Sheet>
    );
  const { account } = ask;
  if (ask.kind === "change")
    return (
      <Sheet open onClose={close} title={account.name}>
        <AccountSettings
          key={account.id}
          account={account}
          tab={ask.tab}
          close={close}
          done={done}
        />
      </Sheet>
    );
  if (ask.kind === "check")
    return (
      <Sheet open onClose={close} title={`${account.name} connection`}>
        <Check
          account={account}
          onSettings={() => onAsk({ kind: "change", account })}
        />
      </Sheet>
    );
  return (
    <Sheet open onClose={close} title={`Remove ${account.name}?`}>
      <Stack gap={14}>
        <Text tone="muted">Its mail and events stay on the server.</Text>
        {remove.error ? <Text tone="danger">{remove.error}</Text> : null}
        <Stack direction="row" gap={8}>
          <Button
            title="Remove"
            variant="danger"
            busy={remove.busy}
            onPress={() =>
              void remove.run({ id: account.id }).then(
                () => (close(), done()),
                () => undefined,
              )
            }
          />
          <Button title="Cancel" variant="ghost" onPress={close} />
        </Stack>
      </Stack>
    </Sheet>
  );
}

/**
 * Where no account is used here yet: the person's own accounts that could be, each opening
 * its sharing, and the providers to add one from.
 */
export function Welcome({
  icon,
  unused,
  unusedLabel,
  ask,
}: {
  icon: string;
  /** The person's accounts not used here. */
  unused: Account[];
  /** What such an account is, as `Not used for mail`. */
  unusedLabel: string;
  ask: (ask: AccountAsk) => void;
}) {
  return (
    <Stack gap={20}>
      <Stack align="center">
        <Icon name={icon} size={40} tone="muted" />
      </Stack>
      {unused.length ? (
        <Group title="Your accounts">
          <List plain>
            {unused.map((account) => (
              <ListItem
                key={account.id}
                title={account.name}
                subtitle={unusedLabel}
                leading={
                  <Avatar
                    name={account.name}
                    email={account.address || undefined}
                    size="sm"
                  />
                }
                onPress={() => ask({ kind: "change", account, tab: "sharing" })}
              />
            ))}
          </List>
        </Group>
      ) : null}
      <Group title="Add an account">
        <ProviderList
          onChoose={(each) => ask({ kind: "add", provider: each.id })}
        />
      </Group>
    </Stack>
  );
}
