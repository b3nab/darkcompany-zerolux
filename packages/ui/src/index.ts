/**
 * What an extension's view is written with: React, these components and these hooks. The
 * app that shows the view gives the components in its own design; the bundle leaves this
 * module out, and the app hands it in.
 */
import type { UiComponents } from "./components";

export type * from "./components";
export * from "./calendar";
export {
  useAction,
  useActionResult,
  useChooseChat,
  useCompact,
  useCopy,
  useActors,
  useDraft,
  useDownload,
  useEvent,
  useGo,
  useOpen,
  useParams,
  useRevision,
  useShortcuts,
  useSpace,
  useToast,
  useUpload,
  useWrite,
} from "./hooks";
export type { Shortcuts } from "./hooks";

export declare const Stack: UiComponents["Stack"];
export declare const Text: UiComponents["Text"];
export declare const Heading: UiComponents["Heading"];
export declare const Markdown: UiComponents["Markdown"];
export declare const Button: UiComponents["Button"];
export declare const IconButton: UiComponents["IconButton"];
export declare const Icon: UiComponents["Icon"];
export declare const Input: UiComponents["Input"];
export declare const Select: UiComponents["Select"];
export declare const Switch: UiComponents["Switch"];
export declare const Check: UiComponents["Check"];
export declare const List: UiComponents["List"];
export declare const ListItem: UiComponents["ListItem"];
export declare const Item: UiComponents["Item"];
export declare const Table: UiComponents["Table"];
export declare const Badge: UiComponents["Badge"];
export declare const Divider: UiComponents["Divider"];
export declare const Empty: UiComponents["Empty"];
export declare const Image: UiComponents["Image"];
export declare const Card: UiComponents["Card"];
export declare const Tabs: UiComponents["Tabs"];
export declare const Sheet: UiComponents["Sheet"];
export declare const Diff: UiComponents["Diff"];
export declare const Spinner: UiComponents["Spinner"];
export declare const Avatar: UiComponents["Avatar"];
export declare const Character: UiComponents["Character"];
export declare const Columns: UiComponents["Columns"];
export declare const Split: UiComponents["Split"];
export declare const Section: UiComponents["Section"];
export declare const Page: UiComponents["Page"];
export declare const FolderInput: UiComponents["FolderInput"];
export declare const DateInput: UiComponents["DateInput"];
export declare const Menu: UiComponents["Menu"];
export declare const FileButton: UiComponents["FileButton"];
export declare const DropZone: UiComponents["DropZone"];
export declare const Html: UiComponents["Html"];
export declare const TokenInput: UiComponents["TokenInput"];
export declare const Kbd: UiComponents["Kbd"];
export declare const TimeGrid: UiComponents["TimeGrid"];
export declare const MonthGrid: UiComponents["MonthGrid"];
export declare const MiniMonth: UiComponents["MiniMonth"];
export declare const Popover: NonNullable<UiComponents["Popover"]>;
