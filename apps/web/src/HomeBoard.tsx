import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import {
  CheckIcon,
  LayoutGridIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { scrollBehavior, useReducedMotion } from "./motion";
import { Coming } from "@/components/coming";
import { cn } from "cn";
import { homeWith, sessionName, useExtensions } from "@zerolux/chat";
import { WithMenu, openContextMenu } from "./native-menus";
import { TabActions, useInTab } from "./strip";
import { ViewDock, ViewHead, viewPlace } from "./view";
import { first, sizeNames, sizes, useKinds } from "./widgets";
import type { Home, Item, Kind, Size } from "./widgets";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const kept = homeWith(first);
/** What one wrote in a widget. */
export const writeOnHome = (id: string, text: string) =>
  kept.change(id, { text });
const spring = { type: "spring" as const, duration: 0.38, bounce: 0.12 };

/** Puts a session or a chat on the home, from anywhere it is. */
export const putOnHome = (kind: "session" | "chat", of: string) =>
  void kept.put(kind, "m", of);

/** The shape of a size, as it takes room on the home. */
function Shape({ size }: { size: Size }) {
  const [w, h] = sizes[size];
  return (
    <svg viewBox="0 0 18 10" aria-hidden className="h-2.5 w-4.5">
      {[0, 1].map((y) =>
        [0, 1, 2, 3].map((x) => (
          <rect
            key={`${x}.${y}`}
            x={x * 4.6}
            y={y * 5.2}
            width={4}
            height={4.6}
            rx={1}
            className={cn(
              "fill-current",
              x < w && y < h ? "opacity-90" : "opacity-20",
            )}
          />
        )),
      )}
    </svg>
  );
}

/**
 * The home, as each one makes it: what they want in sight, where and how large. It starts with
 * what most look for; customizing it moves, resizes, takes away and adds, by hand or by keys.
 */
export function HomeBoard({
  home,
  box,
}: {
  home: Home;
  /** Where one writes, at the foot as on every page. */
  box: ReactNode;
}) {
  const items = kept.use();
  const still = useReducedMotion();
  const transition = still ? { duration: 0 } : spring;
  const kinds = useKinds();
  const kindOf = (item: Item) => kinds.find((kind) => kind.id === item.kind);
  const { extensions, error } = useExtensions();
  const on = new Set(
    (extensions ?? []).filter((one) => one.enabled).map((one) => one.id),
  );
  const offered = kinds.filter((kind) => !kind.from || on.has(kind.from));
  // One whose extension is off waits where it is for it to come back.
  const shown = items.filter((item) => {
    const kind = kindOf(item);
    return kind && (!kind.from || on.has(kind.from));
  });
  const [editing, setEditing] = useState(false);
  const [held, setHeld] = useState<string>();
  const [cols, setCols] = useState(4);
  const grid = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const measure = useCallback((el: HTMLDivElement | null) => {
    page.current = el;
    if (!el) return;
    const seen = new ResizeObserver(() => {
      const width = el.clientWidth;
      setCols(width < 640 ? 1 : width < 900 ? 2 : 4);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (!editing) return;
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setEditing(false);
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, [editing]);

  const by = (id: string, step: number) => {
    // Past the ones that are not shown now.
    const at = shown.findIndex((one) => one.id === id);
    const to = shown[at + step];
    if (to)
      kept.move(
        id,
        kept.current().findIndex((one) => one.id === to.id),
      );
  };
  const resize = (item: Item, step: number) => {
    const all = kindOf(item)!.sizes;
    const area = (size: Size) => sizes[size][0] * sizes[size][1];
    const order = [...all].sort((a, b) => area(a) - area(b));
    const next = order[order.indexOf(item.size) + step];
    if (next) kept.change(item.id, { size: next });
  };
  const add = (kind: Kind, of?: string) => {
    const id = kept.put(kind.id, kind.sizes[0]!, of);
    setTimeout(
      () =>
        grid.current
          ?.querySelector(`[data-widget="${id}"]`)
          ?.scrollIntoView({ block: "center", behavior: scrollBehavior() }),
      80,
    );
  };
  // Held over another, it takes its place; the others make room.
  const over = (id: string, point: { x: number; y: number }) => {
    const target = [
      ...(grid.current?.querySelectorAll<HTMLElement>("[data-widget]") ?? []),
    ].find((el) => {
      if (el.dataset.widget === id) return false;
      const r = el.getBoundingClientRect();
      const inset = 0.22;
      return (
        point.x > r.left + r.width * inset &&
        point.x < r.right - r.width * inset &&
        point.y > r.top + r.height * inset &&
        point.y < r.bottom - r.height * inset
      );
    });
    if (target)
      kept.move(
        id,
        kept.current().findIndex((one) => one.id === target.dataset.widget),
      );
  };

  const inTab = useInTab();
  const where = viewPlace.use();
  const choices = editing ? (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={kept.startOver}
        title="As it was at the start"
      >
        <RotateCcwIcon />
        Start over
      </Button>
      <Button size="sm" onClick={() => setEditing(false)}>
        Done
      </Button>
    </>
  ) : (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => setEditing(true)}
      className="text-muted-foreground"
    >
      <LayoutGridIcon />
      Customize
    </Button>
  );
  return (
    <>
      {inTab && where === "now" && <TabActions>{choices}</TabActions>}
      <ViewHead
        title={new Date().toLocaleDateString(undefined, {
          weekday: "long",
          day: "numeric",
          month: "long",
        })}
        actions={choices}
        className="max-w-330"
        pad="px-6"
      />
      <ViewDock over="box" actions={choices} />
      {/* As many columns as the page has room for, and the same while one chooses what to add:
          what one arranges is what one gets. */}
      <div ref={measure} className="relative flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-5 pb-48 in-data-[view=edge]:pt-1">
          <motion.div
            ref={grid}
            role="list"
            aria-label="Home"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            className="mx-auto grid max-w-330 auto-rows-[13rem] gap-4 [grid-auto-flow:dense]"
          >
            <AnimatePresence initial={false} mode="popLayout">
              {shown.map((item) => {
                const kind = kindOf(item)!;
                const [w, h] = sizes[item.size];
                const title = kind.title_?.(item, home) ?? kind.title;
                const Icon = kind.icon;
                const menu = [
                  ...kind.sizes.map((size) => ({
                    title: sizeNames[size],
                    checked: item.size === size,
                    onPress: () => kept.change(item.id, { size }),
                  })),
                  { divider: true } as const,
                  {
                    title: "Move earlier",
                    icon: "arrow-left",
                    onPress: () => by(item.id, -1),
                  },
                  {
                    title: "Move later",
                    icon: "arrow-right",
                    onPress: () => by(item.id, 1),
                  },
                  { divider: true } as const,
                  {
                    title: "Customize the home",
                    icon: "layout-grid",
                    onPress: () => setEditing(true),
                  },
                  {
                    title: "Take away",
                    icon: "x",
                    onPress: () => kept.take(item.id),
                  },
                ];
                return (
                  <motion.div
                    key={item.id}
                    role="listitem"
                    data-widget={item.id}
                    aria-label={title}
                    layout={!still}
                    drag={editing}
                    dragSnapToOrigin
                    dragMomentum={false}
                    dragElastic={still ? false : 1}
                    onDragStart={() => setHeld(item.id)}
                    onDrag={(_, { point }) =>
                      over(item.id, {
                        x: point.x - scrollX,
                        y: point.y - scrollY,
                      })
                    }
                    onDragEnd={() => setHeld(undefined)}
                    initial={still ? false : { opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.94 }}
                    whileDrag={still ? undefined : { scale: 1.02 }}
                    transition={transition}
                    tabIndex={editing ? 0 : undefined}
                    onKeyDown={(e: React.KeyboardEvent) => {
                      if (!editing || e.target !== e.currentTarget) return;
                      openContextMenu(
                        e,
                        e.currentTarget.querySelector(
                          "[data-slot=context-menu-trigger]",
                        ),
                      );
                      const run: Record<string, () => void> = {
                        ArrowLeft: () => by(item.id, -1),
                        ArrowUp: () => by(item.id, -1),
                        ArrowRight: () => by(item.id, 1),
                        ArrowDown: () => by(item.id, 1),
                        "+": () => resize(item, 1),
                        "=": () => resize(item, 1),
                        "-": () => resize(item, -1),
                        Backspace: () => kept.take(item.id),
                        Delete: () => kept.take(item.id),
                      };
                      if (!run[e.key]) return;
                      e.preventDefault();
                      e.stopPropagation();
                      run[e.key]!();
                    }}
                    style={{
                      gridColumn: `span ${Math.min(w, cols)}`,
                      gridRow: `span ${h}`,
                      zIndex: held === item.id ? 5 : undefined,
                    }}
                    className={cn(
                      "group/widget relative min-w-0 rounded-xl",
                      editing &&
                        "cursor-grab touch-none outline-offset-3 active:cursor-grabbing",
                    )}
                  >
                    <WithMenu
                      entries={menu}
                      render={
                        <section
                          tabIndex={editing ? undefined : 0}
                          aria-label={title}
                          className={cn(
                            "flex h-full flex-col overflow-hidden rounded-xl bg-card ring-1 ring-border transition-shadow",
                            editing && "ring-input",
                            held === item.id &&
                              "shadow-[0_24px_60px_-20px_rgb(0_0_0/.4)]",
                          )}
                        />
                      }
                    >
                      <header className="flex h-10 shrink-0 items-center gap-2 px-4 text-[13px] text-muted-foreground">
                        {kind.of !== undefined && (
                          <Icon aria-hidden className="size-3.5 shrink-0" />
                        )}
                        {kind.to && !editing ? (
                          <Link
                            to={kind.to}
                            className="truncate hover:text-foreground"
                          >
                            {title}
                          </Link>
                        ) : (
                          <h2 className="truncate">{title}</h2>
                        )}
                      </header>
                      <div
                        inert={editing}
                        className={cn(
                          "flex min-h-0 flex-1 flex-col transition-opacity",
                          editing && "opacity-55",
                        )}
                      >
                        {home.chat.known ? (
                          kind.body(item, home)
                        ) : (
                          <Coming
                            rows={item.size === "l" ? 5 : 2}
                            className="px-1.5"
                          />
                        )}
                      </div>
                    </WithMenu>
                    {editing && (
                      <>
                        <button
                          type="button"
                          aria-label={`Take ${title} away`}
                          title="Take away"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => kept.take(item.id)}
                          className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-md bg-popover text-muted-foreground ring-1 ring-border hover:text-foreground"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                        {kind.sizes.length > 1 && (
                          <span
                            role="radiogroup"
                            aria-label={`Size of ${title}`}
                            className="absolute bottom-2.5 left-1/2 flex -translate-x-1/2 items-center rounded-lg bg-popover p-0.5 shadow-sm ring-1 ring-border"
                          >
                            {kind.sizes.map((size) => (
                              <button
                                key={size}
                                type="button"
                                role="radio"
                                aria-checked={item.size === size}
                                aria-label={sizeNames[size]}
                                title={sizeNames[size]}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={() => kept.change(item.id, { size })}
                                className="grid h-7 w-8.5 place-items-center rounded-md text-muted-foreground hover:text-foreground aria-checked:bg-foreground aria-checked:text-background"
                              >
                                <Shape size={size} />
                              </button>
                            ))}
                          </span>
                        )}
                      </>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
            {!editing &&
              !shown.length &&
              (items.length && !extensions && !error ? (
                <Coming />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  style={{ gridColumn: "1 / -1" }}
                  className="grid place-items-center rounded-xl border border-dashed border-input text-[14px] text-muted-foreground hover:text-foreground"
                >
                  Choose what to keep in sight
                </button>
              ))}
          </motion.div>
        </div>
        <AnimatePresence initial={false}>
          {editing && (
            <motion.aside
              aria-label="Add to the home"
              initial={still ? false : { width: 0 }}
              animate={{ width: cols === 1 ? 240 : 320 }}
              exit={{ width: 0 }}
              transition={transition}
              className="min-h-0 shrink-0 overflow-hidden border-l bg-background"
            >
              <Gallery
                kinds={offered}
                items={items}
                home={home}
                add={add}
                name={(id) =>
                  extensions?.find((one) => one.id === id)?.name ?? ""
                }
              />
            </motion.aside>
          )}
        </AnimatePresence>
        {!editing && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-background from-62% to-transparent px-6 pt-10 pb-5">
            <div className="pointer-events-auto">{box}</div>
          </div>
        )}
      </div>
    </>
  );
}

/** What can be added, by where it comes from; what is there already says so. */
function Gallery({
  kinds: all,
  items,
  home,
  add,
  name,
}: {
  kinds: Kind[];
  items: Item[];
  home: Home;
  add: (kind: Kind, of?: string) => void;
  name: (extension: string) => string;
}) {
  const sources = [...new Set(all.map((kind) => kind.from ?? ""))];
  const targets = (kind: Kind) =>
    kind.of === "chat"
      ? home.chat.conversations
          .filter((c) => c.kind === "group" || c.kind === "dm")
          .map((c) => ({ id: c.id, title: c.title }))
      : home.chat.sessions
          .filter((s) => !s.archived_at)
          .sort((a, b) => (b.output_at ?? 0) - (a.output_at ?? 0))
          .slice(0, 12)
          .map((s) => ({
            id: s.id,
            title: s.title || sessionName(s, home.actors),
          }));
  return (
    <div className="flex h-full w-80 flex-col gap-5 overflow-y-auto px-3 pt-4 pb-8">
      {sources.map((source) => (
        <section key={source} className="flex flex-col">
          <h2 className="px-2.5 pb-1.5 text-[13px] text-faint">
            {source ? name(source) : "ZeroLux"}
          </h2>
          {all
            .filter((kind) => (kind.from ?? "") === source)
            .map((kind) => {
              const Icon = kind.icon;
              const there =
                !kind.of && items.some((one) => one.kind === kind.id);
              const line = (
                <>
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-muted-foreground">
                    <Icon className="size-4.5" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[14px]">{kind.title}</span>
                    <span className="text-[12.5px] leading-4.5 text-faint">
                      {kind.about}
                    </span>
                  </span>
                  <span className="grid size-6 shrink-0 place-items-center text-muted-foreground">
                    {there ? (
                      <CheckIcon
                        aria-label="Already there"
                        className="size-4"
                      />
                    ) : (
                      <PlusIcon aria-hidden className="size-4" />
                    )}
                  </span>
                </>
              );
              const look =
                "flex w-full items-center gap-3 rounded-lg p-2.5 text-left transition-colors hover:bg-accent aria-expanded:bg-accent disabled:opacity-60 disabled:hover:bg-transparent";
              return kind.of ? (
                <DropdownMenu key={kind.id}>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label={`Add ${kind.title}`}
                        className={look}
                      />
                    }
                  >
                    {line}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="left"
                    align="start"
                    className="max-h-80 w-64 overflow-y-auto"
                  >
                    {targets(kind).map((one) => (
                      <DropdownMenuItem
                        key={one.id}
                        onClick={() => add(kind, one.id)}
                      >
                        <span className="truncate">{one.title}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <button
                  key={kind.id}
                  type="button"
                  aria-label={`Add ${kind.title}`}
                  disabled={there}
                  onClick={() => add(kind)}
                  className={look}
                >
                  {line}
                </button>
              );
            })}
        </section>
      ))}
      <Link
        to="/extensions"
        className="rounded-lg p-2.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        More of them come with extensions
      </Link>
    </div>
  );
}
