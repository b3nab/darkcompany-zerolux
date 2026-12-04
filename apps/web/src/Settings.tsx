import { useCallback, useEffect, useState } from "react";
import type { SubmitEvent } from "react";
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import { cn } from "cn";
import { ChevronLeftIcon } from "lucide-react";
import {
  ago,
  ApiError,
  deviceName,
  errorMessage,
  multiWorkspace,
  renameWorkspace,
  useUiPieces,
} from "@zerolux/chat";
import type {
  AuthConnection,
  AuthDevice,
  Perform,
  useHosts,
} from "@zerolux/chat";
import { themes } from "@zerolux/theme/themes";
import { ExtensionView } from "./extension-view";
import type { Actor, Workspace } from "./api";
import { useAuthentication } from "./AuthGate";
import { AddComputer, ComputerPage } from "./Computers";
import { desktopConnection } from "./desktop";
import { DesktopSettings } from "./DesktopSettings";
import { useHere } from "./instance";
import { MarketplacesPage } from "./Marketplaces";
import { noticeChoice, notifications } from "./notices";
import { SETTINGS } from "./shell";
import { pageOf } from "./tabs";
import { useTheme } from "./theme";
import type { Light } from "./theme";
import { UpdateSettings } from "./Updates";
import { ActorMark } from "@/components/presence";
import { Row, Section, Title } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkspaceSettings } from "@/components/workspace-settings";

/** A page of the settings, where the bar on their left goes. */
type Entry = {
  to: string;
  label: string;
  /** What its page holds, for the search. */
  words?: string;
};

// The page the settings were left on is the one they open at again.
let last = `${SETTINGS}/profile`;

/**
 * The settings, one place for all of them: yours, this device's, the workspace's and its
 * computers', each a page, named in the bar on the left. On a phone the bar is their first
 * page.
 */
export function SettingsView({
  workspace,
  me,
  owns,
  actors,
  computers,
  back,
  wide,
  busy,
  perform,
}: {
  workspace: Workspace;
  me: Actor;
  owns: boolean;
  actors: Actor[];
  computers: ReturnType<typeof useHosts>;
  /** Where Back goes: the page the window showed before. */
  back: string;
  wide: boolean;
  busy: boolean;
  perform: Perform;
}) {
  const authentication = useAuthentication();
  const here = useHere();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const index = pageOf(pathname) === SETTINGS;
  useEffect(() => {
    if (!index) last = pathname;
  }, [pathname, index]);
  // The sections the workspace's extensions bring, each a page of its own.
  const pieces = useUiPieces("settings");
  const [query, setQuery] = useState("");
  const { hosts } = computers;
  const groups: { label: string; entries: Entry[] }[] = [
    {
      label: "Account",
      entries: [
        { to: "profile", label: "Profile", words: "name email password" },
        ...(authentication
          ? [{ to: "devices", label: "Devices", words: "sign out" }]
          : []),
      ],
    },
    {
      label: "This device",
      entries: [
        { to: "appearance", label: "Appearance", words: "theme light" },
        { to: "notifications", label: "Notifications" },
        ...(desktopConnection()
          ? [{ to: "app", label: "Desktop app", words: "login updates" }]
          : []),
      ],
    },
    {
      label: workspace.workspace.name,
      entries: [
        ...(owns
          ? [
              { to: "general", label: "General", words: "workspace name" },
              ...pieces.map((piece) => ({
                to: `x/${encodeURIComponent(piece.extension)}/${encodeURIComponent(piece.name)}`,
                label: piece.title,
              })),
            ]
          : []),
        ...(here && multiWorkspace(here.health)
          ? [{ to: "marketplaces", label: "Marketplaces", words: "extensions" }]
          : []),
      ],
    },
    {
      label: "Computers",
      entries: hosts?.length
        ? [
            ...hosts.map((host) => ({
              to: `computers/${host.id}`,
              label: host.name,
              words: "accounts claude codex pi open",
            })),
            { to: "computers/add", label: "Add a computer…", words: "code" },
          ]
        : [],
    },
  ];
  const asked = query.trim().toLowerCase();
  const found = groups
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) =>
        `${entry.label} ${entry.words ?? ""} ${group.label}`
          .toLowerCase()
          .includes(asked),
      ),
    }))
    .filter((group) => group.entries.length);

  const bar = (
    <nav aria-label="Settings" className="flex flex-col gap-0.5">
      <Link to={back} className={cn(entry, "self-start")}>
        <ChevronLeftIcon aria-hidden className="size-3.5" />
        Back
      </Link>
      <form
        role="search"
        className="mx-0.5 mt-2"
        onSubmit={(event) => {
          event.preventDefault();
          const first = found[0]?.entries[0];
          if (first) void navigate(`${SETTINGS}/${first.to}`);
        }}
      >
        <Input
          type="search"
          aria-label="Search settings"
          placeholder="Search settings"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-7.5 text-[13px]"
        />
      </form>
      {found.map((group) => (
        <div key={group.label} role="group" aria-label={group.label}>
          <p className="mx-2.5 mt-4.5 mb-1.5 truncate font-mono text-[10.5px] font-medium tracking-[0.12em] text-faint uppercase">
            {group.label}
          </p>
          {group.entries.map((one) => (
            <NavLink
              key={one.to}
              to={`${SETTINGS}/${one.to}`}
              className={entry}
            >
              <span className="truncate">{one.label}</span>
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );
  const page = (
    <Routes>
      <Route
        index
        element={wide ? <Navigate to={last} replace /> : undefined}
      />
      <Route path="profile" element={<Profile me={me} owns={owns} />} />
      {authentication && (
        <Route
          path="devices"
          element={
            <>
              <Title>Devices</Title>
              <Devices
                account={authentication.account}
                email={authentication.identity.user.email}
              />
            </>
          }
        />
      )}
      <Route
        path="appearance"
        element={
          <>
            <Title>Appearance</Title>
            <Section>
              <Appearance />
            </Section>
          </>
        }
      />
      <Route
        path="notifications"
        element={
          <>
            <Title>Notifications</Title>
            <Section>
              <DeviceNotices />
            </Section>
          </>
        }
      />
      <Route
        path="app"
        element={
          <>
            <Title>Desktop app</Title>
            <DesktopSettings />
            <UpdateSettings />
          </>
        }
      />
      {owns && (
        <Route
          path="general"
          element={
            <General workspace={workspace} busy={busy} perform={perform} />
          }
        />
      )}
      {owns && (
        <Route
          path="x/:extension/:name"
          element={<ExtensionSettings pieces={pieces} />}
        />
      )}
      <Route
        path="marketplaces"
        element={
          <>
            <Title>Marketplaces</Title>
            <MarketplacesPage />
          </>
        }
      />
      <Route
        path="computers/add"
        element={
          <AddComputer computers={computers} busy={busy} perform={perform} />
        }
      />
      <Route
        path="computers/:id"
        element={
          <ComputerPage
            computers={computers}
            me={me}
            actors={actors}
            busy={busy}
            perform={perform}
          />
        }
      />
      <Route
        path="*"
        element={<Navigate to={`${SETTINGS}/profile`} replace />}
      />
    </Routes>
  );
  if (wide)
    return (
      <div className="grid min-h-0 flex-1 grid-cols-[15.25rem_minmax(0,1fr)]">
        <div className="overflow-y-auto border-r border-sidebar-border bg-sidebar px-2.5 py-3.5">
          {bar}
        </div>
        <div className="overflow-y-auto px-10 pt-7 pb-15">
          <div className="flex max-w-160 flex-col gap-5">{page}</div>
        </div>
      </div>
    );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-14">
      {index ? (
        bar
      ) : (
        <div className="flex flex-col gap-5">
          <Link to={SETTINGS} className={cn(entry, "-ml-2.5 self-start")}>
            <ChevronLeftIcon aria-hidden className="size-3.5" />
            Settings
          </Link>
          {page}
        </div>
      )}
    </div>
  );
}

const entry =
  "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-foreground";

/** You, as the workspace sees you, and what you sign in with. */
function Profile({ me, owns }: { me: Actor; owns: boolean }) {
  const authentication = useAuthentication();
  const [changing, setChanging] = useState(false);
  return (
    <>
      <Title>Profile</Title>
      {/* TODO: kernel: people rename themselves and add a photo; agents already can be renamed. */}
      <div className="flex items-center gap-3 rounded-xl border bg-card px-5 py-4">
        <ActorMark kind="human" name={me.name} className="size-11 text-base" />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[15px] font-semibold">{me.name}</span>
          <span className="text-xs text-muted-foreground">
            {owns ? "Owner" : "Member"}
          </span>
        </div>
      </div>
      {authentication && (
        <Section>
          <Row label="Email">
            <span className="truncate text-muted-foreground">
              {authentication.identity.user.email}
            </span>
          </Row>
          <Row label="Password">
            <Button
              size="sm"
              variant="outline"
              aria-expanded={changing}
              onClick={() => setChanging(!changing)}
            >
              {changing ? "Cancel" : "Change…"}
            </Button>
          </Row>
          {changing && <Password account={authentication.account} />}
        </Section>
      )}
    </>
  );
}

const MIN_PASSWORD = 8;

function Password({ account }: { account: AuthConnection }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [others, setOthers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const mismatch = again !== "" && again !== next;

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || mismatch || next.length < MIN_PASSWORD) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      await account.changePassword(current, next, others);
      setCurrent("");
      setNext("");
      setAgain("");
      setNote("Password changed.");
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="password-current">Current password</Label>
        <Input
          id="password-current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
          disabled={busy}
          required
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="password-new">New password</Label>
        <Input
          id="password-new"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(event) => setNext(event.target.value)}
          minLength={MIN_PASSWORD}
          disabled={busy}
          required
          aria-describedby="password-new-help"
        />
        <p id="password-new-help" className="text-sm text-muted-foreground">
          At least {MIN_PASSWORD} characters.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="password-again">Confirm the new password</Label>
        <Input
          id="password-again"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(event) => setAgain(event.target.value)}
          disabled={busy}
          required
          aria-invalid={mismatch || undefined}
        />
        {mismatch && (
          <p className="text-sm text-destructive">The two passwords differ.</p>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={others}
          onChange={(event) => setOthers(event.target.checked)}
          disabled={busy}
        />
        Sign out my other devices
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="text-sm text-muted-foreground">
          {note}
        </p>
      )}
      <Button
        type="submit"
        className="self-start"
        disabled={busy || mismatch || next.length < MIN_PASSWORD}
      >
        {busy ? "Changing…" : "Change password"}
      </Button>
    </form>
  );
}

/** What this device tells you about sessions, through the system's notifications. */
function DeviceNotices() {
  const system = notifications();
  const [permission, setPermission] = useState(system?.permission);
  const choice = noticeChoice.use();
  if (!system)
    return (
      <p className="text-sm text-muted-foreground">
        This browser cannot show notifications.
      </p>
    );
  if (permission !== "granted")
    return (
      <div className="flex flex-wrap items-center gap-3">
        {permission === "denied" ? (
          <p className="text-sm text-muted-foreground">
            Notifications are blocked in this browser.
          </p>
        ) : (
          <Button
            size="sm"
            onClick={() =>
              void system
                .requestPermission()
                .then(() => setPermission(system.permission))
            }
          >
            Allow notifications
          </Button>
        )}
      </div>
    );
  return (
    <fieldset className="flex flex-col gap-3">
      {(
        [
          ["needs", "When you're needed"],
          ["finished", "When a session finishes"],
        ] as const
      ).map(([key, label]) => (
        <Label key={key} className="font-normal">
          <Checkbox
            checked={choice[key]}
            onCheckedChange={(checked) =>
              noticeChoice.set({ ...choice, [key]: checked })
            }
          />
          {label}
        </Label>
      ))}
    </fieldset>
  );
}

/** Where you are signed in, each signed out from here. */
function Devices({
  account,
  email,
}: {
  account: AuthConnection;
  email: string;
}) {
  const [list, setList] = useState<{
    devices: AuthDevice[];
    current: string | null;
  }>();
  const [stale, setStale] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setList(await account.devices());
      setStale(false);
    } catch (error) {
      // Better Auth shows your devices only to a sign-in from the last day.
      if (error instanceof ApiError && error.status === 403) setStale(true);
      else setError(errorMessage(error));
    }
  }, [account]);
  useEffect(() => void load(), [load]);

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {stale ? (
        <Section>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void act(async () => {
                await account.signIn(email, password);
                setPassword("");
              });
            }}
          >
            <Label htmlFor="devices-password">Password</Label>
            <div className="flex gap-2">
              <Input
                id="devices-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={busy}
                required
              />
              <Button type="submit" disabled={busy || !password}>
                Confirm
              </Button>
            </div>
          </form>
        </Section>
      ) : list ? (
        <ul className="divide-y rounded-lg border">
          {[...list.devices]
            .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
            .map((device) => {
              const here = device.id === list.current;
              return (
                <li
                  key={device.id}
                  className="flex items-center gap-3 px-4 py-3"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium">
                      {deviceName(device.userAgent)}
                    </span>
                    <span className="truncate text-xs text-faint">
                      {here
                        ? "This device"
                        : `Active ${ago(Date.parse(device.updatedAt))}`}
                      {device.ipAddress && ` · ${device.ipAddress}`}
                    </span>
                  </span>
                  {!here && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void act(() => account.signOutDevice(device.token))
                      }
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              );
            })}
        </ul>
      ) : (
        !error && <p className="text-sm text-muted-foreground">Loading…</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

const lights: [Light, string][] = [
  ["system", "System"],
  ["light", "Daylight"],
  ["dark", "Night"],
];

/** The theme and its light on this device. */
function Appearance() {
  const { theme, light, chooseTheme, chooseLight } = useTheme();
  const choice = (selected: boolean) =>
    selected ? ("default" as const) : ("outline" as const);
  return (
    <>
      <div className="flex flex-col gap-2">
        <span id="theme-label" className="text-sm font-medium">
          Theme
        </span>
        <div
          role="radiogroup"
          aria-labelledby="theme-label"
          className="flex flex-wrap gap-2"
        >
          {themes.map((t) => (
            <Button
              key={t.id}
              role="radio"
              aria-checked={theme === t.id}
              variant={choice(theme === t.id)}
              size="sm"
              onClick={() => chooseTheme(t.id)}
            >
              {t.name}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span id="light-label" className="text-sm font-medium">
          Light
        </span>
        <div
          role="radiogroup"
          aria-labelledby="light-label"
          className="flex flex-wrap gap-2"
        >
          {lights.map(([value, label]) => (
            <Button
              key={value}
              role="radio"
              aria-checked={light === value}
              variant={choice(light === value)}
              size="sm"
              onClick={() => chooseLight(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
    </>
  );
}

/** The workspace's name, for everyone in it: its owner's to change. */
function General({
  workspace,
  busy,
  perform,
}: {
  workspace: Workspace;
  busy: boolean;
  perform: Perform;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <Title>{workspace.workspace.name}</Title>
      <Section>
        <WorkspaceSettings
          workspace={workspace.workspace}
          busy={busy || saving}
          error={error}
          save={async (name) => {
            setSaving(true);
            setError("");
            try {
              await renameWorkspace(name);
              await perform(async () => {});
            } catch (error) {
              setError(errorMessage(error));
            } finally {
              setSaving(false);
            }
          }}
        />
      </Section>
    </>
  );
}

/** The settings an extension brings to the workspace. */
function ExtensionSettings({
  pieces,
}: {
  pieces: ReturnType<typeof useUiPieces>;
}) {
  const { extension, name } = useParams();
  const piece = pieces.find(
    (one) => one.extension === extension && one.name === name,
  );
  return (
    piece && (
      <>
        <Title>{piece.title}</Title>
        <Section>
          <ExtensionView piece={piece} context={{}} />
        </Section>
      </>
    )
  );
}
