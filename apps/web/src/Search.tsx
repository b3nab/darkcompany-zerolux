import { useContext, useState } from "react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  BlocksIcon,
  BotIcon,
  ChartNoAxesColumnIcon,
  HandIcon,
  MessageSquareIcon,
  MoonIcon,
  PaletteIcon,
  PhoneIcon,
  SettingsIcon,
  SquareTerminalIcon,
  SunIcon,
  UserPlusIcon,
} from "lucide-react";
import {
  activityAt,
  folderName,
  harnessLabels,
  isThread,
  matchParts,
  sessionName,
  useHistorySearch,
} from "@zerolux/chat";
import type { Chat, DiscoveredSession } from "@zerolux/chat";
import { SessionOutput } from "./session-output";
import type { MenuItem } from "@zerolux/ui";
import type { Actor } from "./api";
import { ChatFace } from "./List";
import type { SessionControls } from "./session-panel";
import type { PlaceAt } from "./Side";
import { lucideIcon } from "./lucide-icon";
import { useTheme } from "./theme";
import { themes } from "@zerolux/theme/themes";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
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
 * The one search: what one talks with, by name; what was said, by its words; places, people and
 * everything the app does. With nothing written, what one was in last.
 */
export function Search({
  open,
  setOpen,
  chat,
  actors,
  natives,
  places,
  session,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  chat: Chat;
  actors: Actor[];
  natives: DiscoveredSession[] | undefined;
  places: PlaceAt[];
  session?: SessionControls;
}) {
  const navigate = useNavigate();
  const { theme, resolved, chooseTheme, chooseLight } = useTheme();
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const history = useHistorySearch(open ? typed : "");
  const showHistory = Boolean(
    history.searching ||
    history.truncated ||
    history.error ||
    history.more ||
    history.results?.length,
  );
  const run = (action: () => void) => {
    setOpen(false);
    setQuery("");
    action();
  };
  const actor = (id?: string | null) => actors.find((a) => a.id === id);
  const output = useContext(SessionOutput);
  const talks = !open
    ? []
    : [
        ...chat.sessions
          .filter((s) => typed || !s.archived_at)
          .map((s) => {
            const agent = actor(s.actor_id);
            return {
              key: s.id,
              at: activityAt(s, chat),
              to: `/console/${s.id}`,
              mark: agent ? (
                <ActorMark
                  kind="agent"
                  name={agent.name}
                  className="size-5.5 text-[9.5px]"
                />
              ) : (
                <HarnessMark
                  harness={s.harness}
                  className="size-5.5 rounded-[5px] text-[9px]"
                />
              ),
              title: s.title || sessionName(s, actors),
              about: [agent?.name, folderName(s.workspace)]
                .filter(Boolean)
                .join(", "),
              // Its harness by name and its latest words find it too.
              words: `${s.title} ${agent?.name ?? ""} ${s.workspace} ${harnessLabels[s.harness]} ${(output?.read(s.id) ?? s).summary ?? ""}`,
            };
          }),
        ...chat.conversations
          .filter((c) => !isThread(c) || typed)
          .map((c) => ({
            key: c.id,
            at: c.last_message?.created_at ?? 0,
            to: `/chats/${c.id}`,
            mark: (
              <ChatFace
                conversation={c}
                other={
                  c.kind === "dm"
                    ? actor(c.members.at(-1)?.actor_id)
                    : undefined
                }
              />
            ),
            title: c.title,
            about:
              c.kind === "meeting"
                ? "Meeting"
                : c.kind === "thread"
                  ? "Thread"
                  : "Chat",
            words: `${c.title} chat${c.kind === "meeting" ? " meetings" : ""}`,
          })),
        ...(natives ?? []).map((n) => ({
          key: n.id,
          at: n.last_activity_at ?? 0,
          to: `/console/native/${encodeURIComponent(n.id)}`,
          mark: (
            <HarnessMark
              harness={n.harness}
              className="size-5.5 rounded-[5px] border-dashed bg-transparent text-[9px]"
            />
          ),
          title: n.title || "Untitled session",
          about: `${folderName(n.workspace)}, in your terminal`,
          words: `${n.title} ${n.workspace}`,
        })),
      ].sort((a, b) => b.at - a.at);
  const one = (
    icon: ReactNode,
    label: string,
    to: string | (() => void),
    words = "",
  ) => (
    <CommandItem
      key={label}
      value={`${label} ${words}`}
      onSelect={() => run(() => (typeof to === "string" ? navigate(to) : to()))}
    >
      {icon}
      {label}
    </CommandItem>
  );
  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
      title="Search"
      description="Find a conversation, what was said, a place or an action."
      className="top-[12vh] translate-y-0 rounded-2xl! sm:max-w-160 [&_[cmdk-item]>svg:last-child]:hidden"
    >
      <Command label="Search">
        <CommandInput
          value={query}
          onValueChange={setQuery}
          placeholder="Search, or say what to do"
        />
        <CommandList className="max-h-[min(30rem,64vh)]">
          {chat.known && natives && !showHistory && (
            <CommandEmpty>Nothing matches.</CommandEmpty>
          )}
          <CommandGroup heading={typed ? "Conversations" : "Recent"}>
            {talks.slice(0, typed ? undefined : 7).map((talk) => (
              <CommandItem
                key={talk.key}
                value={`${talk.words} ${talk.key}`}
                onSelect={() => run(() => navigate(talk.to))}
              >
                {talk.mark}
                <span className="min-w-0 flex-1 truncate">{talk.title}</span>
                <span className="shrink-0 text-[12.5px] text-faint">
                  {talk.about}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
          {session && (
            <CommandGroup heading="This session">
              {session.tabs.map((tab) => {
                const Icon = lucideIcon(tab.icon);
                return one(
                  <Icon />,
                  tab.title,
                  () => session.show(tab.key),
                  "panel",
                );
              })}
              {typed &&
                commandsOf(session.menu).map(({ item, title }) => {
                  const Icon = lucideIcon(item.icon);
                  return (
                    <CommandItem
                      key={title}
                      value={`session ${title}`}
                      onSelect={() => run(() => item.onPress?.())}
                    >
                      <Icon />
                      {title}
                      {item.checked && <CommandShortcut>✓</CommandShortcut>}
                    </CommandItem>
                  );
                })}
            </CommandGroup>
          )}
          <CommandGroup heading="Begin">
            {one(
              <SquareTerminalIcon />,
              "New session",
              "/?new",
              "start claude codex pi work",
            )}
            {one(
              <MessageSquareIcon />,
              "New chat",
              "/chats/new",
              "message group",
            )}
            {one(<PhoneIcon />, "New meeting", "/meetings?new", "call join")}
            {one(<BotIcon />, "New agent", "/org/hire", "hire")}
            {one(
              <UserPlusIcon />,
              "Invite a person",
              "/org?invite",
              "people member",
            )}
          </CommandGroup>
          {typed && (
            <>
              <CommandGroup heading="People and agents">
                {actors.map((a) => (
                  <CommandItem
                    key={a.id}
                    value={`${a.name} ${a.kind} ${a.id}`}
                    onSelect={() => run(() => navigate(`/org?actor=${a.id}`))}
                  >
                    <ActorMark
                      kind={a.kind}
                      name={a.name}
                      className="size-5.5 text-[9.5px]"
                    />
                    {a.name}
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading="Go to">
                {places.map(({ to, label, icon: Icon }) =>
                  one(<Icon />, label, to),
                )}
                {one(
                  <HandIcon />,
                  "For you",
                  "/approvals",
                  "requests approvals asks waiting",
                )}
                {one(<PhoneIcon />, "Meetings", "/meetings")}
                {one(
                  <BlocksIcon />,
                  "Extensions",
                  "/extensions",
                  "marketplace install",
                )}
                {one(
                  <ChartNoAxesColumnIcon />,
                  "Plans and usage",
                  "/usage",
                  "limits subscription",
                )}
                {one(
                  <SettingsIcon />,
                  "Settings",
                  "/settings",
                  "profile password devices",
                )}
                {one(
                  <SettingsIcon />,
                  "Notifications",
                  "/settings/notifications",
                )}
                {one(
                  <PaletteIcon />,
                  "Appearance",
                  "/settings/appearance",
                  "theme",
                )}
              </CommandGroup>
              <CommandGroup heading="Appearance">
                {one(
                  resolved === "dark" ? <SunIcon /> : <MoonIcon />,
                  resolved === "dark" ? "Light" : "Dark",
                  () => chooseLight(resolved === "dark" ? "light" : "dark"),
                  "appearance theme day night",
                )}
                {themes
                  .filter((t) => t.id !== theme)
                  .map((t) =>
                    one(<PaletteIcon />, `Theme ${t.name}`, () =>
                      chooseTheme(t.id),
                    ),
                  )}
              </CommandGroup>
              {showHistory && (
                <CommandGroup heading="In what was said" forceMount>
                  {(history.searching || history.truncated) && (
                    <p role="status" className="px-2 py-1 text-xs text-faint">
                      {history.searching
                        ? "Searching…"
                        : "Not all history was searched."}
                    </p>
                  )}
                  {history.results?.map((hit) => (
                    <CommandItem
                      key={`${hit.session_id}:${hit.at}:${hit.kind}`}
                      forceMount
                      value={`history ${hit.session_id} ${hit.at} ${hit.kind} ${typed}`}
                      onSelect={() =>
                        run(() =>
                          navigate(`/console/${hit.session_id}?at=${hit.at}`),
                        )
                      }
                      className="items-start"
                    >
                      <HarnessMark
                        harness={hit.harness}
                        className="size-5.5 rounded-[5px] text-[9px]"
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{hit.title}</span>
                        <span className="truncate text-[12.5px] text-muted-foreground">
                          {matchParts(hit.snippet, typed).map((part, i) =>
                            part.match ? (
                              <mark
                                key={i}
                                className="bg-human/25 text-foreground"
                              >
                                {part.text}
                              </mark>
                            ) : (
                              part.text
                            ),
                          )}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                  {history.error && (
                    <p
                      role="alert"
                      className="px-2 py-1 text-xs text-destructive"
                    >
                      History search failed. {history.error}
                    </p>
                  )}
                  {history.more && (
                    <CommandItem
                      forceMount
                      value="more-history"
                      disabled={history.reading}
                      onSelect={history.more}
                    >
                      {history.reading ? "Searching…" : "More"}
                    </CommandItem>
                  )}
                </CommandGroup>
              )}
            </>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
