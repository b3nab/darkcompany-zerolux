import { createContext, Fragment, useContext, useRef } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useShortcuts } from "@zerolux/ui";
import type { PageProps, SectionProps } from "@zerolux/ui";
import { cn } from "cn";
import { WithMenu } from "./native-menus";
import { KeyCap } from "./native-marks";
import { Button } from "@/components/ui/button";

/** The title already shown by the panel that holds a page or split. */
export const PlaceTitle = createContext<string | undefined>(undefined);

/**
 * A screen as the app's own: its header with where you are, the search and what you can do,
 * on two lines where one is too narrow; what it shows below, its own right click where nothing
 * is; an inspector beside it while something is open, over it where there is no room. `/`
 * goes to its search.
 */
export function Page({
  title,
  subtitle,
  search,
  actions,
  inspector,
  menu,
  children,
}: PageProps) {
  const crumbs = typeof title === "string" ? [{ title }] : title;
  const place = useContext(PlaceTitle);
  const named = crumbs.length === 1 && crumbs[0]?.title === place;
  const searching = useRef<HTMLInputElement>(null);
  useShortcuts({ "/": () => searching.current?.focus() }, !!search);
  const wide = inspector?.wide;
  // What is open takes the page's place; the page stays under it, scrolled where it was.
  const cover = inspector?.cover ? inspector : undefined;
  const back = crumbs.at(-1)?.title ?? "";
  return (
    <div
      data-screen
      className="@container/page relative flex min-h-0 min-w-0 flex-1"
    >
      <section
        inert={!!cover}
        className={cn(
          "@container/main flex min-h-0 min-w-0 flex-1 flex-col",
          cover && "invisible",
        )}
      >
        {!named || subtitle || search || actions ? (
          <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b py-2 pr-3 pl-5">
            {!named && (
              <nav
                aria-label="Where you are"
                className="flex min-w-0 shrink items-center gap-0.5"
              >
                {crumbs.map((crumb, at) => {
                  const here = at === crumbs.length - 1;
                  return (
                    <Fragment key={at}>
                      {at > 0 && (
                        <ChevronRightIcon className="size-3.5 shrink-0 text-faint" />
                      )}
                      {here || !crumb.onPress ? (
                        <h1
                          aria-current={here ? "location" : undefined}
                          className={cn(
                            "truncate px-1.5 text-[15px]",
                            here
                              ? "font-semibold tracking-tight"
                              : "text-muted-foreground",
                          )}
                        >
                          {crumb.title}
                        </h1>
                      ) : (
                        <button
                          type="button"
                          onClick={crumb.onPress}
                          className="truncate rounded-sm px-1.5 py-0.5 text-[15px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          {crumb.title}
                        </button>
                      )}
                    </Fragment>
                  );
                })}
              </nav>
            )}
            {subtitle && (
              <span className="truncate text-[12.5px] text-faint">
                {subtitle}
              </span>
            )}
            <span className="flex-1" />
            <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
              {search && (
                <label className="flex h-8 w-56 min-w-0 items-center gap-2 rounded-md border border-input px-2.5 text-faint focus-within:border-ring @max-2xl/main:w-40">
                  <SearchIcon className="size-3.5 shrink-0" />
                  <input
                    ref={searching}
                    type="search"
                    aria-label={search.placeholder}
                    placeholder={search.placeholder}
                    value={search.value}
                    onChange={(event) => search.onChange(event.target.value)}
                    className="peer min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-faint"
                  />
                  <KeyCap keys="/" className="peer-focus:hidden" />
                </label>
              )}
              {actions && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {actions}
                </div>
              )}
            </div>
          </header>
        ) : null}
        <WithMenu
          entries={menu}
          render={
            <div
              {...(menu?.length && {
                tabIndex: 0,
                role: "group",
                "aria-label": back,
              })}
              className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5 outline-offset-[-2px] has-[[role=grid]]:gap-0 has-[[role=grid]]:p-0"
            />
          }
        >
          {children}
        </WithMenu>
      </section>
      {cover && (
        <section
          data-cover
          aria-label={cover.title || back}
          className="absolute inset-0 z-20 flex min-h-0 flex-col bg-background"
        >
          <header className="flex h-14 shrink-0 items-center gap-1 border-b pr-2 pl-1.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={cover.onClose}
              className="min-w-0 shrink gap-1 px-2 text-muted-foreground hover:text-foreground"
            >
              <ChevronLeftIcon />
              <span className="truncate">{back}</span>
            </Button>
            {cover.title && (
              <span className="min-w-0 shrink truncate px-1 text-[12.5px] text-faint tabular-nums">
                {cover.title}
              </span>
            )}
            <span className="flex-1" />
            <div className="flex shrink-0 items-center gap-0.5">
              {cover.actions}
            </div>
          </header>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[47.5rem] flex-col gap-5 px-8 pt-8 pb-16 @max-xl/page:px-4 @max-xl/page:pt-5 [&_[data-heading='1']]:text-2xl [&_[data-heading='1']]:leading-tight">
              {cover.content}
            </div>
          </div>
        </section>
      )}
      {inspector && !cover && (
        <aside
          aria-label={inspector.title}
          className={cn(
            "flex shrink-0 flex-col border-l bg-background @max-3xl/page:absolute @max-3xl/page:inset-y-0 @max-3xl/page:right-0 @max-3xl/page:z-20",
            // A reading pane takes half the page; where there is no room, all of it.
            wide
              ? "w-1/2 min-w-96 @max-3xl/page:w-full @max-3xl/page:min-w-0 @max-3xl/page:border-l-0"
              : "w-80 @max-3xl/page:shadow-xl",
          )}
        >
          <header className="flex min-h-14 shrink-0 items-center gap-1 border-b pr-2 pl-4">
            <h2
              className={cn(
                "min-w-0 flex-1 truncate text-sm",
                wide ? "text-muted-foreground" : "font-semibold",
              )}
            >
              {inspector.title}
            </h2>
            {inspector.actions}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close"
              title="Close"
              onClick={inspector.onClose}
            >
              <XIcon />
            </Button>
          </header>
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col overflow-y-auto",
              wide ? "px-6 py-5 @max-3xl/page:px-4" : "gap-4 p-4",
            )}
          >
            {wide ? (
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
                {inspector.content}
              </div>
            ) : (
              inspector.content
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

/** A group of rows (ListItems) under its name, with what adds to it beside the name. */
export function Section({ title, actions, children }: SectionProps) {
  return (
    <section aria-label={title} className="flex flex-col gap-0.5 px-2 pb-3">
      <header className="flex min-h-7 items-center justify-between gap-2 pr-0.5 pl-2">
        <h3 className="truncate text-[12.5px] r text-faint">{title}</h3>
        <div className="flex items-center">{actions}</div>
      </header>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </section>
  );
}
