import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDownIcon, ChevronLeftIcon, XIcon } from "lucide-react";
import { Attach } from "./attach";
import { lucideIcon } from "./lucide-icon";
import { FolderInput } from "./folder-input";
import {
  MenuEntries,
  MoreMenu,
  WithMenu,
  dragFrom,
  useDropOn,
} from "./native-menus";
import { MiniMonth, MonthGrid, TimeGrid } from "./native-calendar";
import { AnchoredPopover } from "./native-popover";
import { Html } from "./native-html";
import { Item } from "./native-item";
import { KeyCap, PersonMark, Tip, dots, palette, tones } from "./native-marks";
import { TokenInput } from "./native-tokens";
import { Page, Section } from "./native-page";
import { Table } from "./native-table";
import { characterOf, useCharacterOffers } from "@zerolux/chat";
import type { Actor } from "@zerolux/chat";
import { useCompact, useSpace } from "@zerolux/ui";
import type { UiComponents } from "@zerolux/ui";
import { cn } from "cn";
import { MessageText } from "@/components/message-text";
import { Diff } from "@/components/diff";
import { CharacterFace, Faces } from "@/components/character";
import { ActorMark } from "@/components/presence";
import { useWidth } from "@/components/side-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

export { lucideIcon } from "./lucide-icon";

/** Inside a Split's list, rows are the panel's own: compact, without a frame. */
const InPanel = createContext(false);

/** A Split inside a panel keeps the panel's margins: its rows reach into them. */
const Margined = createContext(false);

/** The workspace's people and agents, for the avatars extensions' views show. */
export const UiActors = createContext<Actor[]>([]);

/**
 * Where the Split of a page the app hosts puts its list: a node the app's first column holds
 * while it is open (`columned`), else the Split's own side. None elsewhere, or inside a Split:
 * there the list is drawn beside what it opens.
 */
export interface PageFrame {
  list: HTMLElement;
  columned: boolean;
  /** Says a Split draws the page; what it returns says it no longer does. */
  split: () => () => void;
}
export const PageFrame = createContext<PageFrame | undefined>(undefined);

/** The name the place a view shows in already gives it, as a panel's title. */
export const PlaceTitle = createContext<string | undefined>(undefined);

/** What keeps a press of its own inside a row that is pressed whole. */
const OWN_PRESS =
  "a, button, input, select, textarea, label, summary, [role=button], [role=checkbox], [role=switch]";

/** A field's label above it, when it has one. */
function Labelled({
  label,
  children,
}: {
  label?: string;
  children: React.ReactNode;
}) {
  if (!label) return children;
  return (
    <Field className="gap-1.5">
      <FieldLabel>{label}</FieldLabel>
      {children}
    </Field>
  );
}

/** An icon by its Lucide name, inside a button or beside words. */
function Glyph({ name, className }: { name: string; className?: string }) {
  const Drawn = lucideIcon(name);
  return <Drawn aria-hidden data-icon="inline-start" className={className} />;
}

/**
 * A group's name held at the top while its rows go by: over them it takes a ground, which a
 * page's own (a gradient, a glass) would show as a band where it is not held.
 */
function Stuck({ title }: { title: string }) {
  // A page's body has its padding: held at the very top of its scroll, over the padding too.
  const page = !useContext(InPanel);
  const mark = useRef<HTMLSpanElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const here = mark.current;
    if (!here || typeof IntersectionObserver === "undefined") return;
    let root = here.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY))
      root = root.parentElement;
    const watch = new IntersectionObserver(
      ([seen]) =>
        setStuck(
          !!seen &&
            !seen.isIntersecting &&
            seen.boundingClientRect.top < (seen.rootBounds?.top ?? 0),
        ),
      { root },
    );
    watch.observe(here);
    return () => watch.disconnect();
  }, []);
  return (
    <>
      <span ref={mark} aria-hidden className="h-px" />
      <h3
        className={cn(
          "sticky z-10 -mx-3 -mt-px px-3 pt-2 pb-1.5 font-mono text-[10.5px] font-medium tracking-wider text-faint uppercase",
          page ? "-top-5" : "top-0",
          stuck && "bg-background/90 backdrop-blur-sm",
        )}
      >
        {title}
      </h3>
    </>
  );
}

/** `@zerolux/ui`'s components, drawn with this app's. */
/** How narrow and how wide a Split's list can be dragged, in pixels. */
const SPLIT_MIN = 192;
const SPLIT_MAX = 480;

export const uiComponents: UiComponents = {
  Stack: ({ direction = "column", gap = 12, align, justify, children }) => (
    <div
      className={cn(
        "flex min-w-0",
        // A column holding what fills, as a TimeGrid, gives it the height left.
        direction === "row"
          ? "flex-row flex-wrap"
          : "flex-col has-[[data-fill]]:min-h-0 has-[[data-fill]]:flex-1",
        align === "start" && "items-start",
        align === "center" && "items-center",
        align === "end" && "items-end",
        align === "stretch" && "items-stretch",
        justify === "center" && "justify-center",
        justify === "end" && "justify-end",
        justify === "between" && "justify-between",
      )}
      style={{ gap }}
    >
      {children}
    </div>
  ),
  Text: ({ tone = "default", size = "md", mono, children }) => (
    <p
      className={cn(
        "min-w-0 wrap-anywhere",
        size === "sm" ? "text-xs" : "text-sm",
        mono && "font-mono",
        tones[tone],
      )}
    >
      {children}
    </p>
  ),
  Heading: ({ level = 2, children }) => {
    const Tag = level === 1 ? "h2" : level === 2 ? "h3" : "h4";
    return (
      <Tag
        data-heading={level}
        className={cn(
          "font-semibold tracking-tight",
          level === 1 ? "text-lg" : level === 2 ? "text-base" : "text-sm",
        )}
      >
        {children}
      </Tag>
    );
  },
  Markdown: ({ children, size }) =>
    size === "lg" ? (
      // For reading at length: a size up, the lines apart.
      <div className="min-w-0 [&>*]:text-[15px] [&>*]:leading-[1.6]">
        <MessageText text={children} />
      </div>
    ) : (
      <MessageText text={children} />
    ),
  Button: ({
    title,
    onPress,
    icon,
    variant = "secondary",
    disabled,
    busy,
    shortcut,
    menu,
    anchor,
  }) => {
    const look =
      variant === "primary"
        ? "default"
        : variant === "danger"
          ? "destructive"
          : variant === "ghost"
            ? "ghost"
            : "outline";
    const button = (
      <Button
        size="sm"
        variant={look}
        disabled={disabled || busy}
        onClick={onPress}
        data-anchor={anchor}
        className={menu?.length ? "rounded-r-none" : "self-start"}
      >
        {busy ? (
          <Spinner data-icon="inline-start" />
        ) : (
          icon && <Glyph name={icon} />
        )}
        {title}
        {shortcut && (
          <KeyCap
            keys={shortcut}
            className="-mr-1 border-transparent bg-current/12 text-current opacity-75"
          />
        )}
      </Button>
    );
    if (!menu?.length) return button;
    // Its other ways behind the arrow at its end, the two one button.
    return (
      <span className="flex self-start">
        {button}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-sm"
                variant={look}
                aria-label={`More ways to ${title}`}
                disabled={busy}
                className="rounded-l-none border-l border-l-current/20"
              />
            }
          >
            <ChevronDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            <MenuEntries entries={menu} />
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    );
  },
  IconButton: ({ icon, label, onPress, disabled, shortcut }) => {
    const Drawn = lucideIcon(icon);
    return (
      <Tip label={label} shortcut={shortcut}>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          disabled={disabled}
          onClick={onPress}
        >
          <Drawn />
        </Button>
      </Tip>
    );
  },
  Icon: ({ name, size = 16, tone = "default" }) => {
    const Drawn = lucideIcon(name);
    return (
      <Drawn aria-hidden size={size} className={cn("shrink-0", tones[tone])} />
    );
  },
  Input: ({
    value,
    onChange,
    label,
    placeholder,
    multiline,
    secure,
    disabled,
    autoFocus,
    onSubmit,
    plain,
    lines,
    fill,
  }) => {
    const submit = (event: React.KeyboardEvent) => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing && onSubmit) {
        event.preventDefault();
        onSubmit();
      }
    };
    // At least its lines, as tall as its words beyond them; filling what is left when asked.
    const tall = {
      ...(fill && { "data-fill": "" }),
      style: lines ? { minHeight: `${lines * 1.625 + 1}em` } : undefined,
    };
    if (plain && multiline)
      return (
        <textarea
          {...tall}
          value={value}
          aria-label={label ?? placeholder}
          placeholder={placeholder}
          disabled={disabled}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            "w-full min-w-0 resize-none bg-transparent py-2 text-[14.5px] leading-[1.625] outline-none placeholder:text-faint disabled:opacity-50",
            fill ? "min-h-0 flex-1 overflow-y-auto" : "field-sizing-content",
          )}
        />
      );
    if (plain)
      return (
        <label className="flex h-10 min-w-0 items-center gap-3 border-b border-border/70 transition-colors focus-within:border-ring/70">
          {label && (
            <span className="w-14 shrink-0 text-[13px] text-muted-foreground">
              {label}
            </span>
          )}
          <input
            value={value}
            type={secure ? "password" : "text"}
            aria-label={label ? undefined : placeholder}
            placeholder={placeholder}
            disabled={disabled}
            autoFocus={autoFocus}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={submit}
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint disabled:opacity-50"
          />
        </label>
      );
    return (
      <Labelled label={label}>
        {multiline ? (
          <Textarea
            {...tall}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            autoFocus={autoFocus}
            onChange={(event) => onChange(event.target.value)}
            className={cn(fill && "min-h-0 flex-1 field-sizing-fixed")}
          />
        ) : (
          <Input
            value={value}
            type={secure ? "password" : "text"}
            placeholder={placeholder}
            disabled={disabled}
            autoFocus={autoFocus}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={submit}
          />
        )}
      </Labelled>
    );
  },
  Select: ({ value, options, onChange, label, placeholder, disabled }) => (
    <Labelled label={label}>
      <NativeSelect
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {placeholder && (
          <NativeSelectOption value="" disabled>
            {placeholder}
          </NativeSelectOption>
        )}
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Labelled>
  ),
  Check: ({ value, onChange, label, disabled }) => (
    <Checkbox
      checked={value === true}
      indeterminate={value === "mixed"}
      onCheckedChange={(checked) => onChange(checked)}
      aria-label={label}
      disabled={disabled}
    />
  ),
  Switch: ({ value, onChange, label, disabled }) => (
    <label className="flex items-center gap-2 text-sm">
      <Switch
        checked={value}
        disabled={disabled}
        onCheckedChange={(checked) => onChange(checked)}
      />
      {label}
    </label>
  ),
  List: function List({ title, plain, children }) {
    const margined = useContext(Margined);
    const rows = useContext(InPanel) ? (
      <ul className={cn("flex flex-col gap-0.5", margined ? "-mx-2" : "px-2")}>
        {children}
      </ul>
    ) : plain ? (
      <ul className="-mx-3 flex flex-col gap-px">{children}</ul>
    ) : (
      <ul className="flex flex-col divide-y rounded-md border">{children}</ul>
    );
    if (!title) return rows;
    // Its name stays on top while its rows go by, over them.
    return (
      <section aria-label={title} className="flex flex-col">
        <Stuck title={title} />
        {rows}
      </section>
    );
  },
  ListItem: function ListItem({
    title,
    subtitle,
    leading,
    accessory,
    onPress,
    selected,
    menu,
    drag,
    onDrop,
    anchor,
  }) {
    const panel = useContext(InPanel);
    const drop = useDropOn(onDrop);
    const body = (
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate", panel ? "text-[13.5px]" : "text-sm")}>
          {title}
        </span>
        {subtitle && (
          <span className="truncate text-xs text-muted-foreground">
            {subtitle}
          </span>
        )}
      </span>
    );
    // The whole row is its press, from its icon to what follows its title, but for what has
    // a press of its own in it: a box to tick opens nothing, a menu opens the menu only. What
    // one of those opens elsewhere on the page, as a menu's lines, is not in the row.
    const press =
      onPress &&
      ((event: React.MouseEvent<HTMLLIElement>) => {
        const on = event.target as Element;
        if (!event.currentTarget.contains(on)) return;
        const own = on.closest(OWN_PRESS);
        if (!own || own.hasAttribute("data-row")) onPress();
      });
    return (
      <WithMenu
        entries={menu}
        render={
          <li
            {...(drag && dragFrom(() => [drag]))}
            {...drop.props}
            data-anchor={anchor}
            onClick={press}
            className={cn(
              "group/row flex items-center gap-3",
              panel
                ? "min-h-8 rounded-sm px-2 py-1 text-muted-foreground hover:text-foreground [&_svg]:text-faint"
                : "px-3 py-2",
              onPress && "transition-colors hover:bg-accent",
              // Open beside the list: more than a hover, a mark at its edge too.
              selected &&
                (panel
                  ? "bg-accent text-foreground shadow-[inset_2px_0_0_var(--color-foreground)] [&_svg]:text-foreground"
                  : "bg-accent shadow-[inset_2px_0_0_var(--color-primary)]"),
              drop.over && "bg-ring/15 ring-1 ring-ring/60",
            )}
          />
        }
      >
        {leading}
        {onPress ? (
          // The row for the keyboard and for those who hear it: its press is the row's.
          <button
            type="button"
            data-row
            aria-current={selected || undefined}
            className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:underline"
          >
            {body}
          </button>
        ) : (
          body
        )}
        {accessory}
        {menu?.length ? (
          <MoreMenu entries={menu} label={`${title} actions`} />
        ) : null}
      </WithMenu>
    );
  },
  Item,
  Table,
  Badge: function KitBadge({ tone = "default", dot, color, icon, children }) {
    const Drawn = icon ? lucideIcon(icon) : undefined;
    const colored = color === undefined ? undefined : palette[color];
    // A dot with no words is the dot alone, as a calendar's color.
    if (dot && !icon && (children === undefined || children === null))
      return (
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            colored ? colored.dot : dots[tone],
          )}
        />
      );
    // With a dot, a quiet chip: the dot speaks. Without, the badge as it always was, or a tint.
    const look = dot
      ? "h-5 gap-1.5 rounded-sm bg-accent px-1.5 text-[11.5px] font-normal text-foreground/80"
      : colored
        ? cn("rounded-sm", colored.tint)
        : tone === "accent"
          ? "rounded-sm bg-accent font-normal text-foreground/85"
          : cn(
              tone !== "default" && tone !== "muted" && "font-medium",
              tones[tone],
            );
    return (
      <Badge
        variant={dot || colored || tone === "accent" ? "secondary" : "outline"}
        className={cn(
          "shrink-0",
          (dot || colored || tone === "accent") && "border-transparent",
          look,
        )}
      >
        {dot && (
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              colored ? colored.dot : dots[tone],
            )}
          />
        )}
        {Drawn && <Drawn aria-hidden />}
        {children}
      </Badge>
    );
  },
  Divider: () => <Separator />,
  Empty: ({ icon, children }) =>
    icon ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center text-sm text-muted-foreground">
        <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
          <Glyph name={icon} className="size-5" />
        </span>
        {children}
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">{children}</p>
    ),
  // Only what the view carries: nothing loads from elsewhere.
  Image: ({ src, alt, height }) =>
    src.startsWith("data:image/") ? (
      <img
        src={src}
        alt={alt}
        style={height ? { height } : undefined}
        className="max-h-80 max-w-full rounded-md border object-contain"
      />
    ) : null,
  Card: function DrawnCard({
    title,
    onPress,
    selected,
    menu,
    drag,
    onDrop,
    children,
  }) {
    const drop = useDropOn(onDrop);
    return (
      <WithMenu
        entries={menu}
        render={
          <Card
            size="sm"
            {...(drag && dragFrom(() => [drag]))}
            {...drop.props}
            className={cn(
              "group/row relative",
              selected && "ring-2 ring-ring",
              drop.over && "bg-ring/10 ring-1 ring-ring/60",
            )}
            {...(onPress && {
              role: "button",
              tabIndex: 0,
              // Its own buttons and fields keep their press, and so does a menu it opened elsewhere.
              onClick: (event: React.MouseEvent) => {
                const target = event.target as Element;
                if (
                  event.currentTarget.contains(target) &&
                  !target.closest("button, a, input, select, textarea, label")
                )
                  onPress();
              },
              onKeyDown: (event: React.KeyboardEvent) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onPress();
                }
              },
              className: cn(
                "group/row relative cursor-pointer transition-colors outline-none hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50",
                selected && "ring-2 ring-ring",
                drop.over && "bg-ring/10 ring-1 ring-ring/60",
              ),
            })}
          />
        }
      >
        {title ? (
          <CardHeader className="flex items-center gap-2">
            <CardTitle className="flex-1">{title}</CardTitle>
            {menu?.length ? (
              <MoreMenu entries={menu} label={`${title} actions`} />
            ) : null}
          </CardHeader>
        ) : menu?.length ? (
          // Without a title, its "…" waits in the corner, over nothing it hides.
          <span className="absolute top-1.5 right-1.5 z-1">
            <MoreMenu entries={menu} label="Card actions" />
          </span>
        ) : null}
        <CardContent className="flex flex-col gap-3">{children}</CardContent>
      </WithMenu>
    );
  },
  Tabs: ({ items, value, onChange }) => (
    <Tabs value={value} onValueChange={(next) => onChange(String(next))}>
      <TabsList>
        {items.map((item) => (
          <TabsTrigger key={item.value} value={item.value}>
            {item.label}
            {item.count !== undefined && (
              <span className="font-mono text-[11px] font-normal text-faint tabular-nums">
                {item.count}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  ),
  // A dialog here; a sheet on a phone.
  Sheet: ({ open, onClose, title, fill, size, children }) =>
    size === "large" ? (
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          showCloseButton={false}
          // The view stays in sight under it: a light scrim, no blur.
          overlayClassName="bg-black/25 supports-backdrop-filter:backdrop-blur-none dark:bg-black/45"
          className="flex h-[min(40rem,calc(100dvh-4rem))] w-[min(47.5rem,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 shadow-2xl backdrop-blur-2xl backdrop-saturate-150 sm:max-w-none max-sm:h-dvh max-sm:w-screen max-sm:rounded-none"
        >
          <header className="flex h-11 shrink-0 items-center gap-2 border-b pr-2 pl-5">
            <DialogTitle className="min-w-0 flex-1 truncate text-[13px] font-medium">
              {title}
            </DialogTitle>
            <Tip label="Close" shortcut="escape">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Close"
                onClick={onClose}
              >
                <XIcon />
              </Button>
            </Tip>
          </header>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-3">
            {children}
          </div>
        </DialogContent>
      </Dialog>
    ) : (
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          className={cn(
            // Never taller than the window: what does not fit scrolls under its title.
            "flex max-h-[calc(100dvh-2rem)] flex-col",
            fill && "h-[calc(100dvh-4rem)] sm:max-w-5xl",
          )}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div
            className={cn(
              "-mx-4 flex min-h-0 flex-col gap-3 overflow-y-auto px-4",
              fill && "flex-1",
            )}
          >
            {children}
          </div>
        </DialogContent>
      </Dialog>
    ),
  Diff: function KitDiff({ patch, path, onNote, parts }) {
    // Beside a session, a note says whom it goes to.
    const { context } = useSpace();
    const to = useContext(UiActors).find(
      (one) => one.id === context.actor_id,
    )?.name;
    return (
      <Diff
        patch={patch}
        path={path}
        to={to}
        onNote={onNote}
        parts={
          parts &&
          ((part) => {
            const [first, ...rest] = parts(part);
            return (
              <>
                {first && (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={first.disabled}
                    onClick={first.onPress}
                    className={cn(
                      first.tone === "danger" && "text-destructive",
                    )}
                  >
                    {first.title}
                  </Button>
                )}
                {rest.length > 0 && (
                  // Always in sight: a part is no row that shows it on a hover.
                  <MoreMenu
                    entries={rest}
                    label={`${part.header} actions`}
                    className="opacity-100"
                  />
                )}
              </>
            );
          })
        }
      />
    );
  },
  Spinner: ({ size = "md" }) => (
    <Spinner className={size === "sm" ? "size-3" : "size-4"} />
  ),
  Avatar: function Avatar(props) {
    const actors = useContext(UiActors);
    const small = props.size === "sm" ? "size-6 text-[10px]" : undefined;
    if (props.actorId === undefined)
      return (
        <PersonMark name={props.name} email={props.email} className={small} />
      );
    const actor = actors.find((one) => one.id === props.actorId);
    return (
      <ActorMark
        kind={actor?.kind === "human" ? "human" : "agent"}
        name={actor?.name ?? "?"}
        id={props.actorId}
        className={small}
      />
    );
  },
  Character: function Character(props) {
    const size = props.size ?? 64;
    const library = useContext(Faces);
    const actors = useContext(UiActors);
    const installed = library?.characters.find(
      (one) => one.id === props.character,
    );
    // One the indexes offer is drawn from their card until it is installed.
    const { offers } = useCharacterOffers(
      undefined,
      props.character !== undefined && !installed,
    );
    const box = { width: size, height: size };
    if (props.actorId !== undefined) {
      const actor = actors.find((one) => one.id === props.actorId);
      const face = characterOf(library, props.actorId)?.preview;
      return face ? (
        <CharacterFace preview={face} className="shrink-0" style={box} />
      ) : (
        <span
          className="inline-flex shrink-0"
          style={{ ...box, fontSize: size * 0.36 }}
        >
          <ActorMark
            kind={actor?.kind === "human" ? "human" : "agent"}
            name={actor?.name ?? "?"}
            className="size-full text-[1em]"
          />
        </span>
      );
    }
    const preview = (
      installed ?? offers?.find((one) => one.id === props.character)
    )?.preview;
    return preview ? (
      <CharacterFace preview={preview} className="shrink-0" style={box} />
    ) : (
      <span aria-hidden className="shrink-0" style={box} />
    );
  },
  Split: function Split({
    label,
    actions,
    list,
    footer,
    detail,
    open,
    onBack,
  }) {
    const frame = useContext(PageFrame);
    // Named as its panel already is, the panel says it.
    const named = useContext(PlaceTitle) === label;
    useLayoutEffect(() => frame?.split(), [frame?.split]);
    const width = useWidth(`split-${label}`, 248);
    const [drawn, setDrawn] = useState(width.kept);
    const size = (pixels: number) => {
      const kept = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, pixels));
      setDrawn(kept);
      width.resized(kept);
    };
    // The list in the app's first column, as Chat's and the Console's: here only what it opens.
    const columned = !!frame?.columned;
    const panel = (
      <nav aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {named && !actions ? null : (
          <header className="flex shrink-0 items-center justify-between gap-2 px-4 pt-4 pb-3">
            <h2 className="truncate text-lg font-semibold tracking-tight">
              {named ? "" : label}
            </h2>
            <div className="flex items-center gap-0.5">{actions}</div>
          </header>
        )}
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-y-auto pb-3",
            named && "gap-3 px-3 pt-3",
          )}
        >
          <Margined.Provider value={named}>
            <InPanel.Provider value>{list}</InPanel.Provider>
          </Margined.Provider>
        </div>
        {footer && (
          <div
            className={cn(
              "shrink-0 border-t border-border/60",
              named ? "flex flex-col gap-2 p-3" : "py-1.5",
            )}
          >
            <Margined.Provider value={named}>
              <InPanel.Provider value>{footer}</InPanel.Provider>
            </Margined.Provider>
          </div>
        )}
      </nav>
    );
    // A screen of its own: the list as a panel at the side, all the way down, and what is open
    // beside it. A Split inside it draws its own list.
    return (
      <PageFrame.Provider value={undefined}>
        <div data-screen className="@container flex min-h-0 min-w-0 flex-1">
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col",
              !columned &&
                "@2xl:grid @2xl:grid-cols-[var(--split-list)_auto_minmax(0,1fr)]",
            )}
            style={{ "--split-list": `${drawn}px` } as React.CSSProperties}
          >
            {!columned && (
              <div
                className={cn(
                  // Alone where there is no room for both, it takes the height: its foot
                  // stays at the end.
                  "flex min-h-0 min-w-0 flex-1 flex-col bg-sidebar/40",
                  open && "@max-2xl:hidden",
                )}
              >
                {frame ? <Attach node={frame.list} /> : panel}
              </div>
            )}
            {/* Dragged or moved with the arrows; kept as the app keeps its columns' widths. */}
            {!columned && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={`${label} width`}
                aria-valuenow={drawn}
                aria-valuemin={SPLIT_MIN}
                aria-valuemax={SPLIT_MAX}
                tabIndex={0}
                onPointerDown={(event) => {
                  const from = event.clientX - drawn;
                  const handle = event.currentTarget;
                  handle.setPointerCapture(event.pointerId);
                  const move = (next: PointerEvent) =>
                    size(next.clientX - from);
                  handle.addEventListener("pointermove", move);
                  handle.addEventListener(
                    "pointerup",
                    () => {
                      handle.removeEventListener("pointermove", move);
                      width.keep();
                    },
                    { once: true },
                  );
                }}
                onKeyDown={(event) => {
                  const by = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
                  if (!by) return;
                  event.preventDefault();
                  size(drawn + by);
                  width.keep();
                }}
                className="group/handle hidden w-px cursor-col-resize touch-none justify-center bg-border outline-none after:absolute after:-inset-x-1.5 after:inset-y-0 relative hover:bg-ring focus-visible:bg-ring @2xl:flex"
              />
            )}
            <div
              className={cn(
                "flex min-h-0 min-w-0 flex-1 flex-col",
                // In a panel what is open scrolls in the panel's margins.
                named && "gap-3 overflow-y-auto px-3 pb-3 @2xl:pt-3",
                !open && !columned && "@max-2xl:hidden",
                // What covers the detail has its own way back: one is enough.
                "[&:has([data-cover])>[data-split-back]]:hidden",
              )}
            >
              {!columned && (
                <Button
                  data-split-back
                  variant="ghost"
                  size="sm"
                  className={cn(
                    "self-start @2xl:hidden",
                    named ? "-mx-2 mt-2" : "m-2",
                  )}
                  onClick={onBack}
                >
                  <ChevronLeftIcon />
                  {label}
                </Button>
              )}
              {detail}
            </div>
          </div>
        </div>
        {frame && createPortal(panel, frame.list)}
      </PageFrame.Provider>
    );
  },
  Columns: ({ children }) => (
    <div className="grid auto-cols-[minmax(16rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
      {children}
    </div>
  ),
  DateInput: ({ value, onChange, label, placeholder, disabled }) => (
    <Labelled label={label}>
      <Input
        type="date"
        value={value ?? ""}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || null)}
        className="w-fit"
      />
    </Labelled>
  ),
  Menu: ({ label, icon = "ellipsis", items }) => {
    const Drawn = lucideIcon(icon);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              title={label}
            />
          }
        >
          <Drawn />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <MenuEntries entries={items} />
        </DropdownMenuContent>
      </DropdownMenu>
    );
  },
  Page,
  Section,
  FolderInput,
  FileButton: function FileButton({
    title,
    onFiles,
    multiple,
    variant = "secondary",
    busy,
    disabled,
  }) {
    const picker = useRef<HTMLInputElement>(null);
    const Button = uiComponents.Button;
    return (
      <>
        <input
          ref={picker}
          type="file"
          hidden
          multiple={multiple}
          onChange={(event) => {
            const files = picked(event.target.files);
            // The same file can be picked again.
            event.target.value = "";
            if (files.length) onFiles(files);
          }}
        />
        <Button
          title={title}
          variant={variant}
          busy={busy}
          disabled={disabled}
          onPress={() => picker.current?.click()}
        />
      </>
    );
  },
  Html,
  TokenInput,
  Kbd: ({ keys }) => <KeyCap keys={keys} />,
  TimeGrid,
  MonthGrid,
  MiniMonth,
  // Beside what it is about; on a phone, the sheet a phone shows.
  Popover: function Popover(props) {
    const Sheet = uiComponents.Sheet;
    return useCompact() ? (
      <Sheet open={props.open} onClose={props.onClose} title={props.title}>
        {props.children}
      </Sheet>
    ) : (
      <AnchoredPopover {...props} />
    );
  },
  DropZone: function DropZone({ onFiles, label, disabled, children }) {
    const [over, setOver] = useState(false);
    // Entering a child leaves the parent: what is held is counted, not each crossing.
    const depth = useRef(0);
    const held = (event: React.DragEvent) =>
      !disabled && event.dataTransfer.types.includes("Files");
    return (
      <div
        className="relative flex min-h-0 flex-1 flex-col"
        onDragEnter={(event) => {
          if (!held(event)) return;
          event.preventDefault();
          depth.current += 1;
          setOver(true);
        }}
        onDragOver={(event) => {
          if (held(event)) event.preventDefault();
        }}
        onDragLeave={(event) => {
          if (!held(event)) return;
          depth.current -= 1;
          if (depth.current <= 0) setOver(false);
        }}
        onDrop={(event) => {
          if (!held(event)) return;
          event.preventDefault();
          depth.current = 0;
          setOver(false);
          const files = picked(event.dataTransfer.files);
          if (files.length) onFiles(files);
        }}
      >
        {children}
        {over && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/80 text-sm font-medium">
            {label}
          </div>
        )}
      </div>
    );
  },
};

/** Files as a view gets them: each with its name. */
const picked = (list: FileList | null) =>
  [...(list ?? [])].map((file) => ({ file, name: file.name }));
