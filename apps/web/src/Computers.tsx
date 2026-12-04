import { useId, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { ChevronRightIcon } from "lucide-react";
import {
  hostState,
  joinCommand,
  kernelUrl,
  networkAddress,
  useHostJoining,
  useHostNetwork,
} from "@zerolux/chat";
import type { Host, HostLink, Perform, useHosts } from "@zerolux/chat";
import type { Actor } from "./api";
import { HostAccounts } from "./HostAccounts";
import { onlyHere } from "./Invite";
import { NetworkCard } from "./Network";
import { SETTINGS } from "./shell";
import { Reveal } from "@/components/reveal";
import { Row, Section, Title } from "@/components/settings";
import { Copy } from "@/components/tool-call";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

type Computers = ReturnType<typeof useHosts>;

/** The page of the computer an address names; `here` names the kernel's own. */
export function ComputerPage({
  computers,
  me,
  actors,
  busy,
  perform,
}: {
  computers: Computers;
  me: Actor;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
}) {
  const { id } = useParams();
  const { hosts } = computers;
  if (!hosts) return null;
  const own = hosts.find((host) => host.here);
  const host = id === "here" ? own : hosts.find((one) => one.id === id);
  // A computer that is not (or no longer) the workspace's shows the kernel's own.
  if (!host || id === "here")
    return (
      <Navigate
        to={`${SETTINGS}/${own && id !== own.id ? `computers/${own.id}` : "profile"}`}
        replace
      />
    );
  return (
    <Computer
      key={host.id}
      host={host}
      mine={host.person_id === me.id}
      person={actors.find((actor) => actor.id === host.person_id)?.name}
      computers={computers}
      busy={busy}
      perform={perform}
    />
  );
}

/**
 * One of the computers that run the workspace's sessions, each a person's: on yours only you
 * start and see sessions, unless you open it to the others, who then run their own there with
 * their own harness accounts.
 */
function Computer({
  host,
  mine,
  person,
  computers: { error, change, remove },
  busy,
  perform,
}: {
  host: Host;
  mine: boolean;
  person: string | undefined;
  computers: Computers;
  busy: boolean;
  perform: Perform;
}) {
  const [naming, setNaming] = useState<string>();
  const [removing, setRemoving] = useState(false);
  // The kernel's own computer is on a network: whether others reach it, and where.
  const { network, change: changeNetwork } = useHostNetwork(
    host.here ? host.id : undefined,
  );
  return (
    <>
      {naming === undefined ? (
        <div className="flex items-center gap-2.5">
          <Title>{host.name}</Title>
          {(host.here || host.online) && (
            <span
              role="img"
              aria-label="Online"
              className="size-1.5 shrink-0 rounded-full bg-success shadow-[0_0_6px_var(--color-success)]"
            />
          )}
          {mine && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() => setNaming(host.name)}
            >
              Rename
            </Button>
          )}
        </div>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const name = naming.trim();
            if (name)
              void perform(() => change(host.id, { name })).then(
                (done) => done && setNaming(undefined),
              );
          }}
        >
          <Input
            aria-label="Computer name"
            value={naming}
            autoFocus
            maxLength={100}
            onChange={(event) => setNaming(event.target.value)}
            className="h-8"
          />
          <Button type="submit" size="sm" disabled={busy || !naming.trim()}>
            Save
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setNaming(undefined)}
          >
            Cancel
          </Button>
        </form>
      )}
      <p className="-mt-3 truncate font-mono text-[11px] text-faint">
        {mine ? "Yours" : (person ?? "Someone's")} · {hostState(host)}
        {!mine && ` · ${host.open ? "open" : "closed"}`}
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {network && (
        <Section title="Network">
          <NetworkCard
            network={network}
            change={changeNetwork}
            mine={mine}
            busy={busy}
            perform={perform}
          />
        </Section>
      )}
      {host.here && (mine || host.open) && (
        <Section title={mine ? "Accounts" : "Your accounts here"}>
          <HostAccounts host={host} own={mine} busy={busy} perform={perform} />
        </Section>
      )}
      {mine && (
        <Section>
          <Row label={<Label htmlFor="computer-open">Open to people</Label>}>
            <Switch
              id="computer-open"
              checked={host.open}
              disabled={busy}
              onCheckedChange={(open) =>
                void perform(() => change(host.id, { open }))
              }
            />
          </Row>
        </Section>
      )}
      {mine &&
        !host.here &&
        (removing ? (
          <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-2 text-sm">
            <span className="flex-1">Remove {host.name}?</span>
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => void perform(() => remove(host.id))}
            >
              Remove
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setRemoving(false)}
            >
              Keep it
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => setRemoving(true)}
          >
            Remove…
          </Button>
        ))}
    </>
  );
}

/**
 * Adds one of your computers: a code, valid once for ten minutes, that ZeroLux there joins
 * with at this kernel's address, or its command line; then the computer as it comes online.
 */
export function AddComputer({
  computers: { hosts, link, reload },
  busy,
  perform,
}: {
  computers: Computers;
  busy: boolean;
  perform: Perform;
}) {
  const [name, setName] = useState("");
  const [made, setMade] = useState<HostLink>();
  const [byCommand, setByCommand] = useState(false);
  const panel = useId();
  const joining = useHostJoining(made, hosts, reload);
  const own = hosts?.find((host) => host.here);
  const { network } = useHostNetwork(own?.id);
  // The address the other computer reaches this kernel at; the code says which workspace. A
  // kernel that does not say its network is reached where this page reached it.
  const here = globalThis.location?.href;
  const reached = network ? networkAddress(network) : undefined;
  const address =
    reached ?? (here ? new URL(kernelUrl() || here, here).origin : "");
  const command = made && joinCommand(address, made.code);
  return (
    <>
      <Title>Add a computer</Title>
      {own && network && !reached ? (
        <Section>
          <Row label="Network access is off">
            <Link
              to={`${SETTINGS}/computers/${own.id}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Network
            </Link>
          </Row>
        </Section>
      ) : made && command ? (
        <Section>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 font-mono text-[28px] leading-none font-semibold tracking-[0.18em] break-all">
              {made.code}
            </code>
            <Copy text={made.code} className="opacity-100" />
          </div>
          <p className="text-sm text-muted-foreground">
            On the other computer: ZeroLux › Join a Workspace…
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 truncate font-mono text-xs text-muted-foreground">
              {address}
            </code>
            <Copy text={address} className="opacity-100" />
          </div>
          {!network && onlyHere(address) && (
            <p className="text-xs text-attention">
              This address works only on this computer.
            </p>
          )}
          <p role="status" className="font-mono text-[11px] text-faint">
            {joining?.online
              ? "Online"
              : joining?.joined
                ? "Joined, offline"
                : "Waiting to join… · valid 10 minutes"}
          </p>
          <div>
            <button
              type="button"
              aria-expanded={byCommand}
              aria-controls={panel}
              onClick={() => setByCommand(!byCommand)}
              className="group/fold flex items-center gap-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
            >
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 transition-transform group-aria-expanded/fold:rotate-90 motion-reduce:transition-none"
              />
              Command line
            </button>
            <Reveal open={byCommand} id={panel}>
              <div className="flex flex-col gap-2 pt-2 text-sm">
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 overflow-x-auto rounded-sm bg-muted px-2 py-1.5 font-mono text-[12px] whitespace-nowrap">
                    {command}
                  </code>
                  <Copy text={command} className="opacity-100" />
                </div>
                <p className="text-muted-foreground">
                  Then run{" "}
                  <code className="font-mono text-[12px]">
                    zerolux host run
                  </code>
                  .
                </p>
              </div>
            </Reveal>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => setMade(undefined)}
          >
            {joining?.online ? "Done" : "Close"}
          </Button>
        </Section>
      ) : (
        <Section>
          <form
            className="flex flex-col gap-3.5"
            onSubmit={(event) => {
              event.preventDefault();
              void perform(async () => {
                setMade(await link(name.trim() || undefined));
                setName("");
              });
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="computer-name">Computer name</Label>
              <Input
                id="computer-name"
                placeholder="Studio Mac"
                value={name}
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <Button type="submit" className="self-start" disabled={busy}>
              Make a code
            </Button>
          </form>
        </Section>
      )}
    </>
  );
}
