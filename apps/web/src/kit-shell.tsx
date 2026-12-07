import { useState } from "react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import {
  BlocksIcon,
  BotIcon,
  CalendarIcon,
  LayoutDashboardIcon,
  MailIcon,
  MessagesSquareIcon,
  SearchIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { PageColumn, PageHost, PagePlace } from "./page-host";
import { TabGroups, pagePath, pageSection } from "./shell";
import type { Shell } from "./shell";
import { Sidebar } from "./Sidebar";
import type { Section } from "./Sidebar";
import { SidePanel } from "@/components/side-panel";
import { Kbd, KbdGroup } from "@/components/ui/kbd";

const nothing = () => {};

const SCREENS = {
  mail: { title: "Mail", icon: MailIcon },
  calendar: { title: "Calendar", icon: CalendarIcon },
};

/**
 * A kit screen as the app shows an extension's page: the bar, the first column holding its
 * Split's list, and the page in its tab. Made-up, for the gallery.
 */
export function KitShell({
  screen,
  children,
}: {
  screen: string;
  children: ReactNode;
}) {
  const shown = SCREENS[screen as keyof typeof SCREENS] ?? SCREENS.mail;
  const section = pageSection("kit.gallery", screen);
  const [collapsed, setCollapsed] = useState(false);
  const sections: Section[] = [
    {
      to: "/",
      end: true,
      icon: LayoutDashboardIcon,
      label: "Tonight",
      list: "tonight",
      page: true,
    },
    {
      to: "/console",
      icon: SquareTerminalIcon,
      label: "Console",
      list: "console",
      page: false,
    },
    {
      to: "/agents",
      icon: BotIcon,
      label: "Agents",
      list: "agents",
      page: false,
    },
    {
      to: "/chats",
      icon: MessagesSquareIcon,
      label: "Chat",
      list: "chat",
      page: false,
    },
    ...Object.entries(SCREENS).map(([name, one]) => {
      const list = pageSection("kit.gallery", name);
      return {
        to: pagePath(list),
        icon: one.icon,
        label: one.title,
        list,
        page: true,
      };
    }),
    { to: "/extensions", icon: BlocksIcon, label: "Extensions", page: true },
  ];
  const path = pagePath(section);
  const shell = {
    tabs: undefined,
    pinned: section,
    peek: undefined,
    setPeek: nothing,
    pin: nothing,
    show: nothing,
    close: nothing,
    closeOthers: nothing,
    move: nothing,
    keep: nothing,
    keepLink: nothing,
  } as unknown as Shell;
  return (
    <MemoryRouter initialEntries={[path]}>
      <div className="grid min-h-0 flex-1 grid-cols-[3.25rem_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
        <aside className="row-span-2 flex min-h-0 flex-col border-r border-sidebar-border bg-sidebar">
          <Sidebar sections={sections} lists={shell} />
        </aside>
        <header className="flex h-12 items-center justify-center border-b px-4">
          <span className="flex h-8 w-[min(30rem,40vw)] items-center gap-2 rounded-md border border-input bg-card px-2.5 text-[13px] text-faint">
            <SearchIcon aria-hidden className="size-3.5" />
            Search or run
            <KbdGroup className="ml-auto">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </KbdGroup>
          </span>
        </header>
        <PageHost
          pages={[{ section, title: shown.title, view: children }]}
          columned={(one) => !collapsed && one === section}
        >
          <SidePanel
            id="kit-section"
            wide
            side="start"
            panel={
              <div className="flex min-h-0 flex-1 flex-col bg-card">
                <PageColumn section={section} open={nothing} />
              </div>
            }
            size={288}
            min={208}
            max={480}
            collapsible
            onCollapsed={setCollapsed}
          >
            <TabGroups
              shell={shell}
              tabs={{
                groups: [[{ path, kept: true }]],
                active: [0],
                focus: 0,
              }}
              label={() => ({
                title: shown.title,
                mark: (
                  <shown.icon
                    aria-hidden
                    className="size-3.5 shrink-0 text-faint"
                  />
                ),
              })}
              page={() => <PagePlace section={section} />}
            />
          </SidePanel>
        </PageHost>
      </div>
    </MemoryRouter>
  );
}
