import { useEffect, useId, useRef } from "react";
import type { ItemProps, RowAction } from "@zerolux/ui";
import { rowActions } from "@zerolux/ui/host";
import { cn } from "cn";
import { lucideIcon } from "./lucide-icon";
import { MD, useMedia } from "./media";
import { Tip } from "./native-marks";
import { MoreMenu, WithMenu, dragFrom, useDropOn } from "./native-menus";
import { Button } from "@/components/ui/button";

/**
 * A row's ground as a color of its own, `--row`: what lies over its end (its actions) hides
 * what is under them with that color over the page's, whatever the row's state.
 */
const ground = (pressable: boolean, selected?: boolean) =>
  cn(
    "bg-(--row) [--row:transparent]",
    pressable &&
      "hover:[--row:color-mix(in_oklab,var(--color-accent)_70%,transparent)]",
    // Selected: filled, and a straight bar at its edge.
    selected &&
      "[--row:var(--color-accent)] before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary hover:[--row:var(--color-accent)]",
  );

/** A row's quick buttons, each with its tooltip and keys, then its "…". */
function Actions({
  actions,
  menu,
  title,
  shown,
  line,
}: {
  actions: RowAction[];
  menu: ItemProps["menu"];
  title: string;
  /** Shown without a hover: the row is selected. */
  shown?: boolean;
  line?: boolean;
}) {
  if (!actions.length && !menu?.length) return null;
  return (
    <span
      className={cn(
        // At the row's end, on hover, while selected or focused.
        "absolute z-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-100 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100 has-aria-expanded:opacity-100",
        // A line makes room for them; a stack's lie over its end, on its ground over the page's.
        line
          ? "inset-y-0 right-0 pr-2"
          : "top-1.5 right-1.5 [background:linear-gradient(var(--row),var(--row)),var(--color-background)] mask-[linear-gradient(to_right,transparent,black_1.25rem)] pl-6",
        shown && "opacity-100",
      )}
    >
      {actions.map((action) => {
        const Drawn = lucideIcon(action.icon);
        return (
          <Tip
            key={action.label}
            label={action.label}
            shortcut={action.shortcut}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={action.label}
              onClick={action.onPress}
              className={cn(
                "size-6 text-muted-foreground hover:text-foreground",
                action.tone === "danger" && "hover:text-destructive",
              )}
            >
              <Drawn />
            </Button>
          </Tip>
        );
      })}
      {menu?.length ? (
        <MoreMenu
          entries={menu}
          label={`${title} actions`}
          className="size-6 text-muted-foreground opacity-100"
        />
      ) : null}
    </span>
  );
}

/** Widths a row's shape takes while it is coming, so that rows still coming differ. */
const SHAPES = [
  ["w-24", "w-[58%]"],
  ["w-32", "w-[46%]"],
  ["w-20", "w-[64%]"],
  ["w-28", "w-[40%]"],
  ["w-36", "w-[52%]"],
] as const;

/** A row still coming: its shape, quietly pulsing. */
function Coming({ line }: { line: boolean }) {
  const id = useId();
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const [title, body] = SHAPES[hash % SHAPES.length]!;
  const bar = "h-2.5 rounded-full bg-muted animate-pulse";
  return (
    <li
      aria-hidden
      className={cn(
        "flex",
        line
          ? "h-10 items-center gap-3 pr-3 pl-7"
          : "flex-col gap-2 py-3.5 pr-3 pl-4",
      )}
    >
      <span className={cn(bar, title, line && "shrink-0")} />
      <span className={cn(bar, body)} />
      {line ? (
        <span className={cn(bar, "ml-auto w-10 shrink-0")} />
      ) : (
        <span className={cn(bar, "w-[80%] opacity-60")} />
      )}
    </li>
  );
}

/**
 * A rich row: who or what with when, a line that stands out, a quiet one, its chips; as a
 * `line`, all of that on one line, 40 pixels tall, where the window is wide. The whole row
 * presses; chips and its buttons keep their own press. Unread rows carry a dot at the edge
 * and a stronger weight; hovering one, or selecting it, trades its time for its actions.
 */
export function Item(props: ItemProps) {
  const wide = useMedia(MD);
  if (props.loading) return <Coming line={props.layout === "line" && wide} />;
  return props.layout === "line" && wide ? (
    <Line {...props} />
  ) : (
    <Stacked {...props} />
  );
}

/** The row selected stays in sight, as keys move the selection along a long list. */
function useInSight(selected: boolean | undefined) {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) row.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  return row;
}

/** The row's press: its title, stretched over the whole row. */
function Press({
  named,
  selected,
  onPress,
  className,
  children,
}: {
  named: string;
  selected?: boolean;
  onPress: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      aria-label={named}
      onClick={onPress}
      className={cn(
        "min-w-0 truncate text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** How many a row holds, beside its title, from two on. */
function Count({ count }: { count?: number }) {
  if (!count || count < 2) return null;
  return (
    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
      {count}
    </span>
  );
}

function Line({
  title,
  count,
  meta,
  headline,
  description,
  leading,
  footer,
  unread,
  selected,
  onPress,
  menu,
  actions,
  drag,
  onDrop,
}: ItemProps) {
  const drop = useDropOn(onDrop);
  const row = useInSight(selected);
  const { shown } = rowActions(actions);
  const named = [title, headline].filter(Boolean).join(": ");
  // While its actions show, its time and chips give them their place, and the words stop short.
  const busy = shown.length > 0 || !!menu?.length;
  const away = busy
    ? cn(
        "group-hover/row:invisible group-has-[:focus-visible]/row:invisible",
        selected && "invisible",
      )
    : undefined;
  const weight = unread
    ? "font-semibold text-foreground"
    : "font-normal text-foreground/80";
  return (
    <WithMenu
      entries={menu}
      render={
        <li
          ref={row}
          {...(drag && dragFrom(() => [drag]))}
          {...drop.props}
          data-selected={selected || undefined}
          className={cn(
            "group/row relative flex h-10 items-center gap-3 rounded-md pr-3 pl-7 text-[13px] transition-colors duration-75",
            ground(!!onPress, selected),
            drop.over && "bg-ring/15 ring-1 ring-ring/60",
          )}
        />
      }
    >
      {unread && (
        <span
          aria-hidden
          className="absolute top-1/2 left-2.5 size-2 -translate-y-1/2 rounded-full bg-primary"
        />
      )}
      {leading && <span className="flex shrink-0">{leading}</span>}
      <span className="flex w-44 min-w-0 shrink-0 items-baseline gap-1.5">
        {onPress ? (
          <Press
            named={named}
            selected={selected}
            onPress={onPress}
            className={weight}
          >
            {title}
          </Press>
        ) : (
          <span className={cn("min-w-0 truncate", weight)}>{title}</span>
        )}
        <Count count={count} />
      </span>
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          busy && "group-hover/row:mr-10",
          busy && selected && "mr-10",
        )}
      >
        {headline && <span className={weight}>{headline}</span>}
        {description && (
          <span className="text-muted-foreground">
            {headline ? " — " : ""}
            {description}
          </span>
        )}
      </span>
      {footer && (
        // Pressing a chip presses the row, unless it is a button of its own.
        <span
          className={cn(
            "pointer-events-none relative flex max-w-[40%] shrink-0 items-center gap-1.5 overflow-hidden [&_a]:pointer-events-auto [&_button]:pointer-events-auto",
            away,
          )}
        >
          {footer}
        </span>
      )}
      {meta && (
        <span
          className={cn(
            "w-14 shrink-0 text-right text-xs tabular-nums",
            unread ? "text-foreground" : "text-muted-foreground",
            away,
          )}
        >
          {meta}
        </span>
      )}
      <Actions
        actions={shown}
        menu={menu}
        title={title}
        shown={selected}
        line
      />
    </WithMenu>
  );
}

function Stacked({
  layout,
  title,
  count,
  subtitle,
  meta,
  headline,
  description,
  leading,
  footer,
  unread,
  selected,
  onPress,
  menu,
  actions,
  drag,
  onDrop,
}: ItemProps) {
  const drop = useDropOn(onDrop);
  const row = useInSight(selected);
  const { shown } = rowActions(actions);
  const named = [title, headline].filter(Boolean).join(": ");
  return (
    <WithMenu
      entries={menu}
      render={
        <li
          ref={row}
          {...(drag && dragFrom(() => [drag]))}
          {...drop.props}
          data-selected={selected || undefined}
          className={cn(
            "group/row relative flex gap-3 rounded-lg py-2.5 pr-3 pl-4 transition-colors",
            ground(!!onPress, selected),
            drop.over && "bg-ring/15 ring-1 ring-ring/60",
          )}
        />
      }
    >
      {unread && (
        <span
          aria-hidden
          className="absolute top-[19px] left-1.5 size-1.5 rounded-full bg-primary"
        />
      )}
      {leading && <span className="flex shrink-0 pt-0.5">{leading}</span>}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
            {onPress ? (
              <Press
                named={named}
                selected={selected}
                onPress={onPress}
                className={cn(
                  "text-[13px]",
                  unread ? "font-semibold text-foreground" : "font-medium",
                )}
              >
                {title}
              </Press>
            ) : (
              <span
                className={cn(
                  "min-w-0 truncate text-[13px]",
                  unread ? "font-semibold" : "font-medium",
                )}
              >
                {title}
              </span>
            )}
            <Count count={count} />
            {subtitle && (
              <span className="min-w-0 shrink-[2] truncate text-xs text-faint before:mr-1.5 before:content-['·']">
                {subtitle}
              </span>
            )}
          </span>
          {meta && (
            <span
              className={cn(
                "shrink-0 text-xs text-faint tabular-nums",
                (menu?.length || shown.length) && "group-hover/row:invisible",
                unread && "text-foreground/80",
              )}
            >
              {meta}
            </span>
          )}
        </div>
        {headline && (
          <span
            className={cn(
              "truncate text-[13.5px] leading-snug",
              unread ? "font-semibold text-foreground" : "text-foreground/90",
            )}
          >
            {headline}
          </span>
        )}
        {description && (
          <span
            className={cn(
              "text-[12.5px] leading-[1.45] text-muted-foreground",
              // A line row on a phone: one line of it, the row as short as it can be.
              layout === "line" ? "truncate" : "line-clamp-2",
            )}
          >
            {description}
          </span>
        )}
        {footer && (
          // Pressing a chip presses the row, unless it is a button of its own.
          <span className="pointer-events-none relative mt-1.5 flex flex-wrap items-center gap-1.5 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
            {footer}
          </span>
        )}
      </div>
      <Actions actions={shown} menu={menu} title={title} />
    </WithMenu>
  );
}
