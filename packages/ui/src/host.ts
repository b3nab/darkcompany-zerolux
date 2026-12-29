/**
 * What an app needs to show extensions' native views: the module their bundles require as
 * `@zerolux/ui`, where a view shows, and the views their bundles define.
 */
import { createElement, useMemo } from "react";
import type { ComponentType, ReactNode } from "react";
import { useActions } from "@zerolux/chat";
import type { ExtensionAction } from "@zerolux/chat";
import { componentNames } from "./components";
import type { UiComponents } from "./components";
import * as calendar from "./calendar";
import * as hooks from "./hooks";
import { HereContext } from "./hooks";
import type { Here } from "./hooks";

export type { Here, UiActor } from "./hooks";
export { componentNames } from "./components";
export type { UiComponents } from "./components";
export {
  callAction,
  draftKey,
  eventName,
  listenToasts,
  openAddress,
  receiveFile,
  sendFile,
} from "./hooks";
export { keyLabel, macKeyboard, pressedName, shortcutName } from "./keys";
export { rowActions } from "./rows";
export { diffParts } from "./diff";
export {
  PALETTE,
  colorOf,
  initialsOf,
  isAddress,
  parseAddress,
  splitAddresses,
} from "./people";
export { emailDocument, emailHeight, emailPolicy, htmlText } from "./html";
export type { EmailDocument, EmailLook } from "./html";

const NONE: ExtensionAction[] = [];

/**
 * Where a view shows, for the hooks it calls: the extension's actions are read once here,
 * and the same place gives the same value, so nothing is read again for nothing.
 */
export function UiSpace({
  piece,
  context,
  kernel,
  save,
  open,
  copy,
  chooseChat,
  actors,
  write,
  revision,
  compact,
  params,
  go,
  children,
}: Here & { children: ReactNode }) {
  const { actions, error } = useActions(kernel);
  const place = JSON.stringify(context);
  // By what they are, as the place: a new list of the same people reads nothing again.
  const people = JSON.stringify(
    actors.map(({ id, name, kind }) => ({ id, name, kind })),
  );
  // By what it was opened with: the same words give the view the same params.
  const words = params && JSON.stringify(params);
  const opened = useMemo(
    () => (words ? (JSON.parse(words) as Here["params"]) : undefined),
    [words],
  );
  // Unreadable actions leave the inputs as the view writes them.
  const known = actions ?? (error ? NONE : undefined);
  const value = useMemo(
    () => ({
      piece,
      context: JSON.parse(place) as Here["context"],
      kernel,
      save,
      open,
      copy,
      chooseChat,
      actors: JSON.parse(people) as Here["actors"],
      write,
      revision,
      compact,
      params: opened,
      go,
      actions: known,
    }),
    [
      piece,
      place,
      kernel,
      save,
      open,
      copy,
      chooseChat,
      people,
      write,
      revision,
      compact,
      opened,
      go,
      known,
    ],
  );
  return createElement(HereContext.Provider, { value }, children);
}

/** A Popover as a Sheet, for an app that draws none of its own: what a phone shows anyway. */
const sheetPopover =
  (Sheet: UiComponents["Sheet"]): NonNullable<UiComponents["Popover"]> =>
  ({ open, onClose, title, children }) =>
    createElement(Sheet, { open, onClose, title }, children);

/** `@zerolux/ui` as an app gives it to a view: its components with the shared hooks. */
export function uiModule(components: UiComponents) {
  const missing = componentNames.filter((name) => !components[name]);
  if (missing.length)
    throw new Error(
      `The app lacks ${missing.join(", ")} for extensions' views`,
    );
  return {
    ...components,
    Popover: components.Popover ?? sheetPopover(components.Sheet),
    // The calendars' helpers, as `@zerolux/ui` exports them to a view.
    ...calendar,
    useSpace: hooks.useSpace,
    useAction: hooks.useAction,
    useActionResult: hooks.useActionResult,
    useActors: hooks.useActors,
    useEvent: hooks.useEvent,
    useUpload: hooks.useUpload,
    useDownload: hooks.useDownload,
    useOpen: hooks.useOpen,
    useCopy: hooks.useCopy,
    useDraft: hooks.useDraft,
    useChooseChat: hooks.useChooseChat,
    useWrite: hooks.useWrite,
    useRevision: hooks.useRevision,
    useCompact: hooks.useCompact,
    useParams: hooks.useParams,
    useGo: hooks.useGo,
    useShortcuts: hooks.useShortcuts,
    useToast: hooks.useToast,
  };
}

/** The factory a view's bundle wraps itself in. */
type Factory = (
  module: { exports: Record<string, unknown> },
  exports: Record<string, unknown>,
  require: (name: string) => unknown,
) => void;

declare global {
  // Defined by the app before a view's bundle runs: the bundle calls it with itself.
  var __zeroluxModule: ((entry: string, factory: Factory) => void) | undefined;
}

/**
 * Defines `__zeroluxModule` for views' bundles, which may require only `modules`. `current`
 * names the bundle running now, as the app loads it: its view is kept by that name.
 */
export function moduleHost(
  modules: Record<string, unknown>,
  current: () => string | undefined,
) {
  const views = new Map<string, ComponentType>();
  const require = (name: string) => {
    if (Object.hasOwn(modules, name)) return modules[name];
    throw new Error(
      `A view may use only ${Object.keys(modules).join(", ")}, not ${name}`,
    );
  };
  globalThis.__zeroluxModule = (entry, factory) => {
    const module = { exports: {} as Record<string, unknown> };
    factory(module, module.exports, require);
    const view = module.exports.default;
    if (
      !(
        typeof view === "function" ||
        (typeof view === "object" && view !== null)
      )
    )
      throw new Error(`${entry} gives no view`);
    views.set(current() ?? entry, view as ComponentType);
  };
  return {
    /** The view a bundle defined, by the name it ran under. */
    view: (name: string) => views.get(name),
  };
}
