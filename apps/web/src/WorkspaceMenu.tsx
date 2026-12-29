import { Fragment } from "react";
import { useNavigate } from "react-router";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  NetworkIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  UserPlusIcon,
} from "lucide-react";
import { creationDateLabel, multiWorkspace, workspaceAge } from "@zerolux/chat";
import { activeActors } from "./api";
import type { Workspace } from "./api";
import { keyLabel, runMenuCommand } from "./app-menu";
import {
  desktopConnection,
  desktopSwitch,
  useDesktopWorkspaces,
} from "./desktop";
import {
  pageOf,
  useElsewhere,
  useHere,
  workspaceKeys,
  WorkspaceMark,
} from "./instance";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const unreadDot = "size-1.5 shrink-0 rounded-full bg-foreground";

/** A workspace, or another computer's ZeroLux, to go to from the menu. */
type Choice = {
  key: string;
  name: string;
  here: boolean;
  /** Messages not read yet there. */
  unread?: boolean;
  /** Its page, for a new tab with ⌘ or Ctrl. */
  href?: string;
  /** Opens it instead of this one, or in a new window. */
  open: (newWindow: boolean) => void;
};

/**
 * Where to go: the account's workspaces on this kernel and, in the desktop app, the other
 * computers' ZeroLux it reaches.
 */
export function useChoices(): { label: string; choices: Choice[] }[] {
  const here = useHere();
  const elsewhere = useElsewhere(here);
  const desktop = useDesktopWorkspaces();
  const others = desktop.filter((one) => !one.here);
  const own = desktop.find((one) => one.here);
  const groups: { label: string; choices: Choice[] }[] = [];
  if (here && (here.workspaces.length > 1 || others.length > 0))
    groups.push({
      label: own
        ? (own.computer ?? "This computer")
        : (globalThis.location?.host ?? ""),
      choices: here.workspaces.map((workspace) => ({
        key: workspace.id,
        name: workspace.name,
        here: workspace.id === here.workspace.id,
        unread: (elsewhere[workspace.id]?.unread ?? 0) > 0,
        href: desktopConnection() ? undefined : `${pageOf(workspace)}/`,
        open: (newWindow) => here.open(workspace, newWindow),
      })),
    });
  if (others.length > 0)
    groups.push({
      label: "Other computers",
      choices: others.map((one) => ({
        key: one.profile,
        name: one.name,
        here: false,
        open: (newWindow) =>
          void desktopSwitch(one.profile, newWindow).catch(() => {}),
      })),
    });
  return groups;
}

/**
 * The workspace you are in, how old it is and how many work in it; and the others, to go to
 * here, or with ⌘ or Ctrl in a new window or tab.
 */
export function WorkspaceMenu({
  workspace,
  bare,
}: {
  workspace: Workspace;
  /** Its mark stands beside it already. */
  bare?: boolean;
}) {
  const navigate = useNavigate();
  const here = useHere();
  const groups = useChoices();
  const all = groups.flatMap((group) => group.choices);
  const members = activeActors(workspace.actors).length;
  const info = workspace.workspace;
  const { name } = info;
  const line = `${workspaceAge(info)} · ${members} member${members === 1 ? "" : "s"}`;
  const others = all.filter((choice) => !choice.here);
  const unread = others.some((choice) => choice.unread);
  const desktop = !!desktopConnection();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            title={`${name} · ${line}`}
            className="flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 transition-colors hover:bg-accent aria-expanded:bg-accent"
          />
        }
      >
        {!bare && <WorkspaceMark name={name} />}
        <span className="truncate text-[13.5px] font-semibold">{name}</span>
        {unread && <span aria-hidden className={unreadDot} />}
        <ChevronsUpDownIcon
          aria-hidden
          className="size-3.5 shrink-0 text-faint"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col gap-0.5">
            <span className="truncate text-[13.5px] font-semibold text-foreground">
              {name}
            </span>
            <span
              title={creationDateLabel(info)}
              className="truncate text-[12.5px] font-normal"
            >
              {line}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuItem onClick={() => navigate("/org")}>
            <NetworkIcon />
            People
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate("/org/hire")}>
            <UserPlusIcon />
            New agent
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {groups.map((group) => (
          <Fragment key={group.label}>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="truncate text-[12.5px] font-normal">
                {group.label}
              </DropdownMenuLabel>
              {group.choices.map((choice) => {
                const at = all.indexOf(choice);
                return (
                  <DropdownMenuItem
                    key={choice.key}
                    render={
                      choice.href && !choice.here ? (
                        <a href={choice.href} />
                      ) : undefined
                    }
                    onClick={(event) => {
                      if (choice.here) return;
                      event.preventDefault();
                      choice.open(event.metaKey || event.ctrlKey);
                    }}
                    onAuxClick={(event) => {
                      if (choice.here || event.button !== 1) return;
                      event.preventDefault();
                      choice.open(true);
                    }}
                  >
                    <WorkspaceMark name={choice.name} className="size-5" />
                    <span className="truncate">{choice.name}</span>
                    <span className="ml-auto flex items-center gap-1.5">
                      {choice.unread && !choice.here && (
                        <span aria-label="Unread" className={unreadDot} />
                      )}
                      {choice.here && <CheckIcon aria-label="Open" />}
                      {at < 9 && here?.workspaces[at]?.id === choice.key && (
                        <DropdownMenuShortcut>
                          {keyLabel(workspaceKeys(at + 1))}
                        </DropdownMenuShortcut>
                      )}
                    </span>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          </Fragment>
        ))}
        {(desktop || (here && multiWorkspace(here.health))) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {here && multiWorkspace(here.health) && (
                <DropdownMenuItem onClick={() => here.create()}>
                  <PlusIcon />
                  New Workspace…
                </DropdownMenuItem>
              )}
              {desktop && (
                <DropdownMenuItem
                  onClick={() => runMenuCommand("manage-workspaces")}
                >
                  <SlidersHorizontalIcon />
                  Manage Workspaces…
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
