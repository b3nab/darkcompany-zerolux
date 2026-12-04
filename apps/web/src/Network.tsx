import { useId, useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { deviceName } from "@zerolux/chat";
import type { HostNetwork, NetworkChange, Perform } from "@zerolux/chat";
import { cn } from "cn";
import { useAuthentication } from "./AuthGate";
import { desktopConnection } from "./desktop";
import { Reveal } from "@/components/reveal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** An address only its own computer reaches. */
const loopback = (address: string) =>
  /^(127\.|::1$|\[::1\]$|localhost$)/.test(address);

/** Whether this page reached the kernel through the network that is being closed. */
const reachedByNetwork = (network: HostNetwork, host: string) =>
  host.toLowerCase() === network.name ||
  network.interfaces.some((one) =>
    one.addresses.includes(host.replace(/^\[|\]$/g, "")),
  );

/** Names as a sentence lists them: "a", "a and b", "a, b and c". */
const listed = (names: string[]) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * The kernel's computer on its network: whether other devices reach it, the addresses it has
 * for them and its name there; and, closed until asked, its port and the addresses it is
 * reached at from outside, which start it again. Only its person changes it, and only where
 * something keeps the kernel's network (`changeable`).
 */
export function NetworkCard({
  network,
  change,
  mine,
  busy,
  perform,
}: {
  network: HostNetwork;
  change: (change: NetworkChange) => Promise<HostNetwork>;
  /** The computer is one's own: its network is one's to change. */
  mine: boolean;
  busy: boolean;
  perform: Perform;
}) {
  const authentication = useAuthentication();
  const may = mine && network.changeable;
  const panel = useId();
  const [advanced, setAdvanced] = useState(false);
  // Those that reach it through its network, named before it closes; none while not asked.
  const [closing, setClosing] = useState<string[]>();
  const fields = {
    port: String(network.port),
    public_origin: network.public_origin ?? "",
    public_livekit_url: network.public_livekit_url ?? "",
  };
  const [typed, setTyped] = useState<Partial<typeof fields>>({});
  const shown = { ...fields, ...typed };
  const port = Number(shown.port);
  const changed = (Object.keys(fields) as (keyof typeof fields)[]).some(
    (key) => shown[key].trim() !== fields[key],
  );
  const valid = Number.isInteger(port) && port >= 1 && port <= 65535;

  async function askToClose() {
    const here = globalThis.location?.hostname ?? "";
    const names = reachedByNetwork(network, here) ? ["This device"] : [];
    try {
      const list = await authentication?.account.devices();
      for (const device of list?.devices ?? [])
        if (
          device.id !== list!.current &&
          device.ipAddress &&
          !loopback(device.ipAddress)
        )
          names.push(deviceName(device.userAgent));
    } catch {
      // Its devices are shown only to a recent sign-in: without them, only the question.
    }
    setClosing([...new Set(names)]);
  }
  const apply = () =>
    perform(async () => {
      const before = network.port;
      const after = await change({
        port,
        public_origin: shown.public_origin.trim() || null,
        public_livekit_url: shown.public_livekit_url.trim() || null,
      });
      setTyped({});
      // A browser that reached it at its old port finds it at the new one; the desktop app
      // brings its own windows there.
      const page = globalThis.location;
      if (
        after.port !== before &&
        !desktopConnection() &&
        page?.port === String(before)
      )
        setTimeout(() => {
          const next = new URL(page.href);
          next.port = String(after.port);
          page.assign(next);
        }, 1500);
    });

  return (
    <div className="rounded-[10px] border">
      <div className="flex items-center gap-2.5 px-3.5 py-3">
        <Label htmlFor="network-access" className="flex-1 font-medium">
          Network access
        </Label>
        <Switch
          id="network-access"
          checked={network.access}
          disabled={busy || !may}
          onCheckedChange={(access) =>
            access
              ? void perform(async () => void (await change({ access })))
              : void askToClose()
          }
        />
      </div>
      {(network.interfaces.length > 0 || network.name) && (
        <dl
          data-off={!network.access || undefined}
          className="flex flex-col gap-1.5 px-3.5 pb-2.5 font-mono text-xs data-off:opacity-40"
        >
          {network.interfaces.flatMap((one) =>
            one.addresses.map((address) => (
              <div key={address} className="flex justify-between gap-3">
                <dt className="flex min-w-0 items-center gap-2">
                  {network.access && (
                    <span
                      aria-hidden
                      className="size-1.5 shrink-0 rounded-full bg-success shadow-[0_0_6px_var(--color-success)]"
                    />
                  )}
                  <span className="truncate">{one.name}</span>
                </dt>
                <dd className="truncate text-muted-foreground">{address}</dd>
              </div>
            )),
          )}
          {network.access && network.name && (
            <div className="flex justify-between gap-3">
              <dt className="font-sans text-muted-foreground">Name</dt>
              <dd className="truncate text-muted-foreground">{network.name}</dd>
            </div>
          )}
        </dl>
      )}
      <div className="border-t">
        <button
          type="button"
          aria-expanded={advanced}
          aria-controls={panel}
          onClick={() => setAdvanced(!advanced)}
          className="group/fold flex w-full items-center gap-1 px-3.5 py-3 text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
        >
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 transition-transform group-aria-expanded/fold:rotate-90 motion-reduce:transition-none"
          />
          Advanced
        </button>
        <Reveal open={advanced} id={panel}>
          <form
            className="flex flex-col gap-3 px-3.5 pb-3.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (may && changed && valid && !busy) void apply();
            }}
          >
            {(
              [
                ["port", "Port", "number", "4310"],
                [
                  "public_origin",
                  "Public web address",
                  "url",
                  "https://workspace.example",
                ],
                [
                  "public_livekit_url",
                  "Public call address",
                  "url",
                  "wss://calls.example",
                ],
              ] as const
            ).map(([field, label, type, placeholder]) => (
              <div key={field} className="flex flex-col gap-2">
                <Label htmlFor={`network-${field}`}>{label}</Label>
                <Input
                  id={`network-${field}`}
                  type={type}
                  value={shown[field]}
                  placeholder={placeholder}
                  readOnly={!may}
                  disabled={busy}
                  required={field === "port"}
                  {...(field === "port" ? { min: 1, max: 65535, step: 1 } : {})}
                  onChange={(event) =>
                    setTyped({ ...typed, [field]: event.target.value })
                  }
                  className={cn(field !== "port" && "font-mono text-[13px]")}
                />
              </div>
            ))}
            {may && (
              <Button
                type="submit"
                size="sm"
                className="self-start"
                disabled={busy || !changed || !valid}
              >
                Apply and restart
              </Button>
            )}
          </form>
        </Reveal>
      </div>
      <Dialog
        open={closing !== undefined}
        onOpenChange={(open) => !open && setClosing(undefined)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Turn off network access?</DialogTitle>
            {!!closing?.length && (
              <DialogDescription>
                {listed(closing)} disconnect{closing.length === 1 ? "s" : ""}.
              </DialogDescription>
            )}
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setClosing(undefined)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setClosing(undefined);
                void perform(
                  async () => void (await change({ access: false })),
                );
              }}
            >
              Turn off
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
