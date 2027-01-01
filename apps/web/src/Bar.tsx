import type { Ref } from "react";
import { PanelLeftIcon, SearchIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "cn";
import type { Workspace } from "./api";
import { appKeys, keyLabel } from "./app-menu";
import { windowDragProps } from "./desktop";
import { WorkspaceMenu } from "./WorkspaceMenu";
import { Button } from "@/components/ui/button";

/** The head of the window's side: the workspace, what one looks for, and its places. */
export function BarHead({
  ref,
  workspace,
  inset,
  close,
  begin,
  search,
}: {
  ref: Ref<HTMLDivElement>;
  workspace: Workspace;
  /** The system's window buttons lie over its start. */
  inset: boolean;
  close: () => void;
  /** Begins one more of what the list holds, for who may. */
  begin?: { label: string; icon: LucideIcon; keys?: string; run: () => void };
  search: () => void;
}) {
  return (
    <div ref={ref} className="flex flex-col pb-2">
      <div
        {...windowDragProps()}
        className={cn(
          "flex h-11 shrink-0 items-center justify-between gap-1 pr-2 pl-2.5",
          inset && "pl-[calc(92px-var(--rail))]",
        )}
      >
        <span className="min-w-0">
          <WorkspaceMenu workspace={workspace} bare />
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Hide the sidebar"
          title={`Hide the sidebar  ${keyLabel(appKeys("B"))}`}
          onClick={close}
          className="text-faint"
        >
          <PanelLeftIcon />
        </Button>
      </div>
      <div className="flex flex-col gap-1 px-2.5 pb-2">
        {begin && (
          <button
            type="button"
            onClick={begin.run}
            className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13.5px] transition-colors hover:bg-accent"
          >
            <begin.icon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            {begin.label}
            {begin.keys && (
              <kbd className="ml-auto font-sans text-[12px] text-faint">
                {begin.keys}
              </kbd>
            )}
          </button>
        )}
        <button
          type="button"
          onClick={search}
          className="flex h-8 w-full items-center gap-2.5 rounded-md bg-background px-2.5 text-[13px] text-faint ring-1 ring-border transition-colors hover:text-foreground hover:ring-input"
        >
          <SearchIcon aria-hidden className="size-4 shrink-0" />
          Search
          <kbd className="ml-auto font-sans text-[12px]">
            {keyLabel(appKeys("K"))}
          </kbd>
        </button>
      </div>
    </div>
  );
}
