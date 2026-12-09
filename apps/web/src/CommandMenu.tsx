import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  BellIcon,
  BlocksIcon,
  LayoutDashboardIcon,
  MessagesSquareIcon,
  MoonIcon,
  NetworkIcon,
  PaletteIcon,
  PhoneIcon,
  PlusIcon,
  RefreshCwIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SquareTerminalIcon,
  StampIcon,
  SunIcon,
  UserIcon,
  UserPlusIcon,
} from "lucide-react";
import {
  errorMessage,
  harnessLabels,
  homeLabel,
  isThread,
} from "@zerolux/chat";
import type { Chat, Discovery, Perform } from "@zerolux/chat";
import type { MenuItem } from "@zerolux/ui";
import { themes } from "@zerolux/theme/themes";
import { useTheme } from "./theme";
import { HarnessMark } from "@/components/profile";
import { lucideIcon } from "./lucide-icon";
import type { SessionControls } from "./session-panel";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";

// The home's name follows the hour; ⌘K finds it by either name.
const pages = () => [
  {
    to: "/",
    label: homeLabel(),
    value: "Tonight Today",
    icon: LayoutDashboardIcon,
  },
  {
    to: "/console",
    label: "Console",
    value: "Console agent sessions output interrupt",
    icon: SquareTerminalIcon,
  },
  { to: "/chats", label: "Chat", icon: MessagesSquareIcon },
  {
    to: "/extensions",
    label: "Extensions",
    value: "Extensions actions settings enable disable",
    icon: BlocksIcon,
  },
  {
    to: "/org",
    label: "Org",
    value: "Org organization team people agents",
    icon: NetworkIcon,
  },
  { to: "/meetings", label: "Meetings", icon: PhoneIcon },
  { to: "/approvals", label: "Approvals", icon: StampIcon },
  {
    to: "/settings",
    label: "Settings",
    value: "Settings devices workspace name computers accounts",
    icon: SettingsIcon,
  },
  {
    to: "/settings/profile",
    label: "Profile",
    value: "Profile email password",
    icon: UserIcon,
  },
  {
    to: "/settings/appearance",
    label: "Appearance",
    value: "Appearance theme light",
    icon: SlidersHorizontalIcon,
  },
  {
    to: "/settings/notifications",
    label: "Notifications",
    icon: BellIcon,
  },
];

/** A menu's lines as commands: a submenu's choices each a command of their own. */
const commandsOf = (entries: SessionControls["menu"]) =>
  entries.flatMap((entry): { item: MenuItem; title: string }[] =>
    "title" in entry
      ? entry.items
        ? (entry.items.filter((one) => "title" in one) as MenuItem[]).map(
            (one) => ({
              item: { ...one, icon: one.icon ?? entry.icon },
              title: `${entry.title}: ${one.title}`,
            }),
          )
        : [{ item: entry, title: entry.title }]
      : [],
  );

/**
 * ⌘K: go anywhere, open a chat, hire a running session, run an action. With a session in
 * front, its panel's tabs and its menu come first.
 */
export function CommandMenu({
  open,
  setOpen,
  chat,
  perform,
  session,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  chat: Chat;
  perform: Perform;
  session?: SessionControls;
}) {
  const navigate = useNavigate();
  const { theme, resolved, chooseTheme, chooseLight } = useTheme();
  const [discovery, setDiscovery] = useState<Discovery>();
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState("");

  async function look() {
    setLooking(true);
    try {
      setDiscovery(await chat.discover());
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLooking(false);
    }
  }
  useEffect(() => {
    // The sessions on this machine are looked up each time the menu opens, never on a timer.
    if (open) void look();
    // look only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };
  const hired = (harness: string, nativeId: string) =>
    chat.sessions.some(
      (s) =>
        s.status !== "stopped" &&
        s.harness === harness &&
        s.native_session_id === nativeId,
    );
  const sessions = (discovery?.sessions ?? [])
    .filter((d) => !hired(d.harness, d.native_session_id))
    .sort(
      (a, b) =>
        Number(b.availability === "attachable") -
          Number(a.availability === "attachable") ||
        (b.last_activity_at ?? 0) - (a.last_activity_at ?? 0),
    );
  const chats = chat.conversations.filter((c) => !isThread(c));

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Search or run a command"
      description="Go to a page, open a chat, hire a running session."
      className="sm:max-w-160"
    >
      <Command>
        <CommandInput placeholder="Search or run a command" />
        <CommandList className="max-h-[min(28rem,60vh)]">
          <CommandEmpty>Nothing matches.</CommandEmpty>
          {session && (
            <CommandGroup heading="This session">
              {session.tabs.map((tab) => {
                const Icon = lucideIcon(tab.icon);
                return (
                  <CommandItem
                    key={tab.key}
                    value={`panel ${tab.title} ${tab.key}`}
                    data-session-tab={tab.key}
                    onSelect={() => run(() => session.show(tab.key))}
                  >
                    <Icon />
                    {tab.title}
                  </CommandItem>
                );
              })}
              {commandsOf(session.menu).map(({ item, title }) => {
                const Icon = lucideIcon(item.icon);
                return (
                  <CommandItem
                    key={title}
                    value={`session ${title}`}
                    data-session-action={title}
                    onSelect={() => run(() => item.onPress?.())}
                    className={
                      item.tone === "danger" ? "text-destructive" : undefined
                    }
                  >
                    <Icon />
                    {title}
                    {item.checked && <CommandShortcut>✓</CommandShortcut>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}
          <CommandGroup heading="Go to">
            {pages().map(({ to, label, value, icon: Icon }) => (
              <CommandItem
                key={to}
                value={value ?? label}
                onSelect={() => run(() => navigate(to))}
              >
                <Icon />
                {label}
              </CommandItem>
            ))}
          </CommandGroup>
          {chats.length > 0 && (
            <CommandGroup heading="Chats">
              {chats.map((c) => (
                <CommandItem
                  key={c.id}
                  value={`chat ${c.title} ${c.id}`}
                  onSelect={() => run(() => navigate(`/chats/${c.id}`))}
                >
                  <MessagesSquareIcon />
                  {c.title}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading="Hire a running session">
            {sessions.map((d) => {
              const ready = d.availability === "attachable";
              return (
                <CommandItem
                  key={d.id}
                  value={`hire ${d.title} ${harnessLabels[d.harness]} ${d.workspace} ${d.id}`}
                  disabled={!ready}
                  onSelect={() =>
                    run(
                      () =>
                        void perform(async () => {
                          await chat.attach(d.id, {
                            name: d.title || harnessLabels[d.harness],
                          });
                          navigate("/org");
                        }),
                    )
                  }
                  className="items-start py-2"
                >
                  <HarnessMark harness={d.harness} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-medium">
                      {d.title || "Untitled session"}
                    </span>
                    <span
                      data-attention={!ready || undefined}
                      className="truncate font-mono text-[11px] text-faint data-attention:text-attention"
                    >
                      {harnessLabels[d.harness]} ·{" "}
                      {ready ? d.workspace : (d.reason ?? "Unavailable")}
                    </span>
                  </span>
                  {ready && <CommandShortcut>Hire ↵</CommandShortcut>}
                </CommandItem>
              );
            })}
            <CommandItem
              value="look for sessions again"
              onSelect={() => void look()}
            >
              <RefreshCwIcon />
              {looking
                ? "Looking for sessions…"
                : error
                  ? `Could not look: ${error}`
                  : sessions.length
                    ? "Look for sessions again"
                    : "No sessions to hire. Look again"}
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => run(() => navigate("/chats/new"))}>
              <PlusIcon />
              New chat
            </CommandItem>
            <CommandItem onSelect={() => run(() => navigate("/org/hire"))}>
              <UserPlusIcon />
              Hire an agent
            </CommandItem>
            <CommandItem
              onSelect={() =>
                run(() => chooseLight(resolved === "dark" ? "light" : "dark"))
              }
            >
              {resolved === "dark" ? <SunIcon /> : <MoonIcon />}
              {resolved === "dark" ? "Switch to daylight" : "Switch to night"}
            </CommandItem>
            {themes
              .filter((t) => t.id !== theme)
              .map((t) => (
                <CommandItem
                  key={t.id}
                  value={`Theme ${t.name}`}
                  onSelect={() => run(() => chooseTheme(t.id))}
                >
                  <PaletteIcon />
                  {`Theme: ${t.name}`}
                </CommandItem>
              ))}
          </CommandGroup>
        </CommandList>
        <footer className="flex items-center gap-4 border-t px-4 py-2.5 font-mono text-[11px] text-faint">
          <span>↑↓ move</span>
          <span>↵ open</span>
          <span>esc close</span>
        </footer>
      </Command>
    </CommandDialog>
  );
}
