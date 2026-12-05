import type { ComponentType, ReactNode } from "react";
import type { MiniMonthProps, MonthGridProps, TimeGridProps } from "./calendar";

/**
 * How loud a part says what it says; `agent` and `human` in the lights the app gives agents
 * and people, `attention` for what waits on someone.
 */
export type Tone =
  | "default"
  | "muted"
  | "success"
  | "warning"
  | "danger"
  | "agent"
  | "human"
  | "attention";

/** One of six steady colors, the same as an author's in a group chat: a calendar's, a label's. */
export type PaletteColor = 0 | 1 | 2 | 3 | 4 | 5;

/** An option among others, by its value. */
export interface Choice {
  value: string;
  label: string;
}

/** Parts one above another, or side by side. */
export interface StackProps {
  /** As in a described view's `stack`: a column by default. */
  direction?: "column" | "row";
  /** Space between the parts, in points. */
  gap?: number;
  align?: "start" | "center" | "end" | "stretch";
  children?: ReactNode;
}

/** Words that break where they must, long addresses and links too, inside their box. */
export interface TextProps {
  tone?: Tone;
  size?: "sm" | "md";
  /** Machines' text: handles, ids, times, code. */
  mono?: boolean;
  children?: ReactNode;
}

export interface HeadingProps {
  level?: 1 | 2 | 3;
  children?: ReactNode;
}

/** Text written in Markdown, drawn as the app draws messages. */
export interface MarkdownProps {
  children: string;
}

export interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  /** Running what it started: it waits, and shows it. */
  busy?: boolean;
  /**
   * The keys that do it on a computer, shown in it, as `mod+enter`: `useShortcuts` makes them
   * work. Phones show none.
   */
  shortcut?: string;
}

/** An icon by its Lucide name, as `kanban` or `file-text`; one the app lacks shows as a puzzle. */
export interface IconProps {
  name: string;
  size?: number;
  tone?: Tone;
}

export interface IconButtonProps {
  icon: string;
  /** What it does, for those who hear the screen. */
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

export interface InputProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  multiline?: boolean;
  secure?: boolean;
  disabled?: boolean;
  /** Ready to type in as it shows, as in a sheet that asks for a name. */
  autoFocus?: boolean;
  onSubmit?: () => void;
}

export interface SelectProps {
  value: string;
  options: Choice[];
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
}

export interface SwitchProps {
  value: boolean;
  onChange: (value: boolean) => void;
  label?: string;
  disabled?: boolean;
}

/** Rows in a frame of their own; each row is a `ListItem` or an `Item`. */
export interface ListProps {
  /** Its group's name, held at the top while its rows scroll by: "Today", "Yesterday". */
  title?: string;
  /** Its rows straight on the page, with no frame around them: a mailbox's messages. */
  plain?: boolean;
  children?: ReactNode;
}

/**
 * What can be dragged and where it lands: a row or a card carries `drag`, the id it is known
 * by; one with `onDrop` takes what is dropped on it, as a folder takes files. On a phone,
 * nothing drags: its menu moves things instead.
 */
export interface Droppable {
  drag?: string;
  /** `copy`: ⌥ was held, as in Finder, to copy instead of moving. */
  onDrop?: (ids: string[], copy: boolean) => void;
}

export interface ListItemProps extends Droppable {
  title: string;
  subtitle?: string;
  /** Before the title: an icon or an avatar. */
  leading?: ReactNode;
  /** After it: a badge, a switch, a count. */
  accessory?: ReactNode;
  /** A row that does something shows that it does. */
  onPress?: () => void;
  /** The row open beside the list, as in a Split. */
  selected?: boolean;
  /** What can be done with it: its "…", a right click, a long press on a phone. */
  menu?: MenuEntry[];
}

/**
 * A rich row, as a message, a task or an event in a list: who or what on the first line with
 * when beside it, then a line that stands out, then a quieter one, then its chips.
 */
export interface ItemProps extends Droppable {
  /** First line: who or what, as a sender. */
  title: string;
  /** Beside the title, quieter: a sender's domain, a project. */
  subtitle?: string;
  /** At the end of the first line, small: a time. */
  meta?: string;
  /** Second line, standing out: a subject. */
  headline?: string;
  /** Under it, quiet, up to two lines: a preview. */
  description?: string;
  /** Before it all: an Avatar or an Icon. */
  leading?: ReactNode;
  /** Under it all: Badges. */
  footer?: ReactNode;
  /** Not read yet: marked, and in a stronger weight. */
  unread?: boolean;
  /** The row open beside the list. */
  selected?: boolean;
  onPress?: () => void;
  /** What can be done with it: its "…" on hover, a right click, a long press on a phone. */
  menu?: MenuEntry[];
}

/** A group of rows under its name, with what can be added to it, as a source and its projects. */
export interface SectionProps {
  title: string;
  /** Beside the name: an IconButton or a Menu. */
  actions?: ReactNode;
  children?: ReactNode;
}

export interface TableColumn {
  key: string;
  title: string;
  /** Numbers and sizes end on the right. */
  align?: "start" | "end";
}

export interface TableRow extends Droppable {
  /** How it is known in a selection and a drag. */
  id: string;
  /** Its icon by Lucide name, large in the icons view. */
  icon?: string;
  cells: Record<string, ReactNode>;
  /** Opens it: a double click or Enter, a tap on a phone. */
  onOpen?: () => void;
  /** What can be done with it: a right click, a long press on a phone. */
  menu?: MenuEntry[];
}

/**
 * Rows under their columns, chosen as in the system's own lists: a click, ⌘ for more, ⇧ for a
 * range, ⌘A for all and Esc for none; on a phone, Select and taps.
 */
export interface TableProps {
  columns: TableColumn[];
  rows: TableRow[];
  /** As a list under the columns, or as icons named by the first column, as in Finder. */
  view?: "list" | "icons";
  /** The rows chosen, by id; without `onSelect` none are. */
  selected?: string[];
  onSelect?: (ids: string[]) => void;
  /**
   * What can be done with all the rows chosen: in a bar along the bottom while more than one
   * is, and on a right click among them.
   */
  selectionMenu?: MenuEntry[];
  /** The column it is sorted by; pressing a column's title sorts by it, again the other way. */
  sort?: { key: string; descending?: boolean };
  onSort?: (sort: { key: string; descending: boolean }) => void;
  /** Said when there are no rows. */
  empty?: string;
}

/** A badge's tones: any part's, or `accent`, quietly filled. */
export type BadgeTone = Tone | "accent";

/**
 * A short status or label. Its text takes its tone; with a `dot`, the dot does and the text
 * stays quiet, as a chip.
 */
export interface BadgeProps {
  tone?: BadgeTone;
  /** A dot before the text, in the tone's color (or `color`'s). */
  dot?: boolean;
  /** One of the palette's colors, as a calendar's: its dot's, or the badge's own tint. */
  color?: PaletteColor;
  /** An icon before the text, by its Lucide name. */
  icon?: string;
  children?: ReactNode;
}

/** Said where there is nothing yet to show. */
export interface EmptyProps {
  children?: ReactNode;
}

/** An image carried in the view itself (`data:image/…`): nothing loads from outside. */
export interface ImageProps {
  src: string;
  alt: string;
  height?: number;
}

export interface CardProps extends Droppable {
  title?: string;
  /** A card that opens something shows that it does. */
  onPress?: () => void;
  /** The card open beside the list, as a task in the inspector. */
  selected?: boolean;
  /** What can be done with it: its "…" by the title, a right click, a long press on a phone. */
  menu?: MenuEntry[];
  children?: ReactNode;
}

/** Cards side by side, each as wide as the others, scrolled sideways when they do not fit. */
export interface ColumnsProps {
  children?: ReactNode;
}

/**
 * A list beside what is chosen in it, as a storage's places beside their files. Where there is
 * room both show, the list at the side, as wide as the reader drags it; on a phone the list
 * shows, and once something is open its detail takes its place, with the way back.
 */
export interface SplitProps {
  /** What the list holds: its label, its title on top, and the way back to it. */
  label: string;
  /** Beside the list's title: what adds to it, as an IconButton. */
  actions?: ReactNode;
  list: ReactNode;
  detail: ReactNode;
  /** Something in the list is open: on a phone its detail shows instead of the list. */
  open: boolean;
  /** Back to the list, on a phone. */
  onBack: () => void;
}

/** A day, as `YYYY-MM-DD`, picked with the system's calendar; `null` is none. */
export interface DateInputProps {
  value: string | null;
  onChange: (value: string | null) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
}

/** Something to do with what a row shows; with `items`, a submenu of choices instead. */
export interface MenuItem {
  title: string;
  icon?: string;
  tone?: "danger";
  disabled?: boolean;
  /** The choice made, among its neighbours, as the current status. */
  checked?: boolean;
  /** The keys that do it on a computer, as the system writes them: `⌘⌫`, `⇧⌘N`. */
  shortcut?: string;
  onPress?: () => void;
  items?: MenuEntry[];
  /** Picks files instead, as a FileButton: Upload in a folder's menu. */
  onFiles?: (files: PickedFile[]) => void;
  multiple?: boolean;
}

/** A line of a menu: something to do, a line between groups, or a group's name. */
export type MenuEntry = MenuItem | { divider: true } | { section: string };

/** What can be done with something, behind one button: a menu here, an action sheet on a phone. */
export interface MenuProps {
  /** What the button opens, for those who hear the screen. */
  label: string;
  /** Its icon, by Lucide name; `ellipsis` by default. */
  icon?: string;
  items: MenuEntry[];
}

/** A place on the way to where a page is: pressing one goes back to it. */
export interface Crumb {
  title: string;
  onPress?: () => void;
}

/**
 * A screen as the app's own are: a header that says where you are and holds what you can do,
 * then what it shows; while something is open in it, an inspector beside it.
 */
export interface PageProps {
  /** Where you are: a title, or the way to it, the last being here. */
  title: string | Crumb[];
  /** Beside the title: a key, a source. */
  subtitle?: string;
  /** Searching what the page shows, in its header. */
  search?: {
    placeholder: string;
    value: string;
    onChange: (value: string) => void;
  };
  /** In the header: Tabs for views, Buttons, a Menu. A primary Button is the page's main action. */
  actions?: ReactNode;
  /** What is open, beside what the page shows; on a phone, over it. */
  inspector?: {
    title: string;
    content: ReactNode;
    onClose: () => void;
    /** A reading pane: half the page, as a message open beside its mailbox. */
    wide?: boolean;
    /** In its header, before its Close: IconButtons, a Menu. */
    actions?: ReactNode;
  };
  /** What can be done where nothing is: a right click on the empty page, a long press. */
  menu?: MenuEntry[];
  children?: ReactNode;
}

/**
 * A folder on the computer ZeroLux runs on, chosen and never typed: with the system's own
 * panel where that computer is this one, else in a sheet that walks its folders.
 */
export interface FolderInputProps {
  value: string | null;
  onChange: (path: string) => void;
  label?: string;
  disabled?: boolean;
}

/** A file a person picked or dropped, with its name. */
export interface PickedFile {
  file: Blob;
  name: string;
}

/** A button that opens the system's choice of files. */
export interface FileButtonProps {
  title: string;
  onFiles: (files: PickedFile[]) => void;
  multiple?: boolean;
  variant?: ButtonProps["variant"];
  busy?: boolean;
  disabled?: boolean;
}

/** Where files dragged onto the view land; on a phone, only what it holds. */
export interface DropZoneProps {
  onFiles: (files: PickedFile[]) => void;
  /** Said while files are held over it. */
  label: string;
  disabled?: boolean;
  children?: ReactNode;
}

/** A view among others, with how many things it holds when that is worth saying. */
export interface TabItem extends Choice {
  count?: number;
}

/** A choice among views of the same thing; what each shows is the view's own. */
export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange: (value: string) => void;
}

/** Over the view, until it is closed: a sheet on a phone, a dialog elsewhere. */
export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Its content takes the sheet's height and scrolls by itself, as a Diff does. */
  fill?: boolean;
  children?: ReactNode;
}

/**
 * One file's changes, line by line as git shows them: its unified diff, with the numbers the
 * lines have in the file. With `onNote`, lines are picked to write a note on, given back as
 * the words to send: the file, the lines, then the note. It stays open until they are sent.
 */
export interface DiffProps {
  /** The file's unified diff, as git gives it. */
  patch: string;
  /** The file, as a note on its lines names it. */
  path: string;
  onNote?: (text: string) => Promise<void>;
}

export interface SpinnerProps {
  size?: "sm" | "md";
}

/**
 * Someone, as the app marks them: a person or an agent of the workspace by `actorId`, or
 * anyone else by name and address, their initials on a color that stays theirs.
 */
export type AvatarProps =
  | { actorId: string; size?: "sm" | "md" }
  | { name: string; email?: string; size?: "sm" | "md"; actorId?: undefined };

/**
 * An email's HTML, shown safely: nothing in it runs, links open outside the app, and nothing
 * loads from the web unless `allowRemote`. As tall as it is; quoted earlier messages folded.
 * A message that paints itself shows on the light page it was made for; a plain one in the
 * theme's colors.
 */
export interface HtmlProps {
  html: string;
  /** Images, styles and fonts from the web load too. */
  allowRemote?: boolean;
  /** Offered where something from the web was held back: Load images. */
  onAllowRemote?: () => void;
  /** A link pressed; without it, web addresses open in the device's browser. */
  onLink?: (url: string) => void;
}

/** One way to finish what is being typed in a TokenInput: what it adds, who it is. */
export interface Suggestion {
  /** What it adds, as `Dana Ortiz <dana@example.com>`. */
  value: string;
  label: string;
  /** Under the label: an address. */
  detail?: string;
}

/**
 * Values as chips, as a message's recipients: typed, then Enter, a comma or leaving the field
 * adds one; Backspace in an empty field removes the last; a pasted list is split.
 */
export interface TokenInputProps {
  values: string[];
  onChange: (values: string[]) => void;
  /** Before the chips: "To". */
  label?: string;
  placeholder?: string;
  /** What finishes the words typed so far. */
  suggest?: (query: string) => Suggestion[] | Promise<Suggestion[]>;
  /** Each value is an email address, with a name or bare: one that is not shows as wrong. */
  addresses?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
}

/**
 * Keys that do something, as `useShortcuts` names them (`j`, `mod+enter`), written as the
 * system writes them: a hint on computers, nothing on phones.
 */
export interface KbdProps {
  keys: string;
}

/** What a view says just happened, with one thing to do about it: "Message sent · Undo". */
export interface Toast {
  title: string;
  description?: string;
  tone?: "default" | "success" | "danger";
  action?: { title: string; onPress: () => void };
}

/**
 * The components an extension's view draws with. Each app gives its own, in its design:
 * the same props mean the same thing everywhere.
 */
export interface UiComponents {
  Stack: ComponentType<StackProps>;
  Text: ComponentType<TextProps>;
  Heading: ComponentType<HeadingProps>;
  Markdown: ComponentType<MarkdownProps>;
  Button: ComponentType<ButtonProps>;
  IconButton: ComponentType<IconButtonProps>;
  Icon: ComponentType<IconProps>;
  Input: ComponentType<InputProps>;
  Select: ComponentType<SelectProps>;
  Switch: ComponentType<SwitchProps>;
  List: ComponentType<ListProps>;
  ListItem: ComponentType<ListItemProps>;
  Item: ComponentType<ItemProps>;
  Table: ComponentType<TableProps>;
  Badge: ComponentType<BadgeProps>;
  Divider: ComponentType;
  Empty: ComponentType<EmptyProps>;
  Image: ComponentType<ImageProps>;
  Card: ComponentType<CardProps>;
  Tabs: ComponentType<TabsProps>;
  Sheet: ComponentType<SheetProps>;
  Diff: ComponentType<DiffProps>;
  Spinner: ComponentType<SpinnerProps>;
  Avatar: ComponentType<AvatarProps>;
  Columns: ComponentType<ColumnsProps>;
  Split: ComponentType<SplitProps>;
  Section: ComponentType<SectionProps>;
  Page: ComponentType<PageProps>;
  FolderInput: ComponentType<FolderInputProps>;
  DateInput: ComponentType<DateInputProps>;
  Menu: ComponentType<MenuProps>;
  FileButton: ComponentType<FileButtonProps>;
  DropZone: ComponentType<DropZoneProps>;
  Html: ComponentType<HtmlProps>;
  TokenInput: ComponentType<TokenInputProps>;
  Kbd: ComponentType<KbdProps>;
  TimeGrid: ComponentType<TimeGridProps>;
  MonthGrid: ComponentType<MonthGridProps>;
  MiniMonth: ComponentType<MiniMonthProps>;
}

/** The components' names, as the apps must give them all. */
export const componentNames = [
  "Stack",
  "Text",
  "Heading",
  "Markdown",
  "Button",
  "IconButton",
  "Icon",
  "Input",
  "Select",
  "Switch",
  "List",
  "ListItem",
  "Item",
  "Table",
  "Badge",
  "Divider",
  "Empty",
  "Image",
  "Card",
  "Tabs",
  "Sheet",
  "Diff",
  "Spinner",
  "Avatar",
  "Columns",
  "Split",
  "Section",
  "Page",
  "FolderInput",
  "DateInput",
  "Menu",
  "FileButton",
  "DropZone",
  "Html",
  "TokenInput",
  "Kbd",
  "TimeGrid",
  "MonthGrid",
  "MiniMonth",
] as const satisfies readonly (keyof UiComponents)[];
