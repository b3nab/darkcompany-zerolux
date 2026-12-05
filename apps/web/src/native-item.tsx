import type { ItemProps } from "@zerolux/ui";
import { cn } from "cn";
import { MoreMenu, WithMenu, dragFrom, useDropOn } from "./native-menus";

/**
 * A rich row: who or what with when, a line that stands out, a quiet one, its chips. The
 * whole row presses; chips and its "…" keep their own press. Unread rows carry a dot at the
 * edge and a stronger weight; hovering one trades its time for its "…".
 */
export function Item({
  title,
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
  drag,
  onDrop,
}: ItemProps) {
  const drop = useDropOn(onDrop);
  const named = [title, headline].filter(Boolean).join(": ");
  return (
    <WithMenu
      entries={menu}
      render={
        <li
          {...(drag && dragFrom(() => [drag]))}
          {...drop.props}
          className={cn(
            "group/row relative flex gap-3 rounded-lg py-2.5 pr-3 pl-4 transition-colors",
            onPress && "hover:bg-accent/60",
            selected && "bg-accent hover:bg-accent",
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
              // The row's press: its title, stretched over the whole row.
              <button
                type="button"
                aria-current={selected || undefined}
                aria-label={named}
                onClick={onPress}
                className={cn(
                  "min-w-0 truncate text-left text-[13px] outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/60",
                  unread ? "font-semibold text-foreground" : "font-medium",
                )}
              >
                {title}
              </button>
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
            {subtitle && (
              <span className="min-w-0 shrink-[2] truncate text-xs text-faint before:mr-1.5 before:content-['·']">
                {subtitle}
              </span>
            )}
          </span>
          {meta && (
            <span
              className={cn(
                "shrink-0 font-mono text-[11px] text-faint tabular-nums",
                menu?.length && "group-hover/row:invisible",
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
          <span className="line-clamp-2 text-[12.5px] leading-[1.45] text-muted-foreground">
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
      {menu?.length ? (
        <span className="absolute top-1.5 right-1.5 z-1">
          <MoreMenu entries={menu} label={`${title} actions`} />
        </span>
      ) : null}
    </WithMenu>
  );
}
