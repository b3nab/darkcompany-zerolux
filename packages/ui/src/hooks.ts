import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  draftOf,
  errorMessage,
  listenUi,
  request,
  requestFile,
  runAction,
  saveDraft,
  withContext,
} from "@zerolux/chat";
import type {
  ExtensionAction,
  JsonSchema,
  UiContext,
  UiPiece,
} from "@zerolux/chat";
import type { Toast } from "./components";
import { macKeyboard, pressedName, shortcutName, typingIn } from "./keys";

/** A person or an agent of the workspace. */
export interface UiActor {
  id: string;
  name: string;
  kind: "human" | "agent";
}

/** Where a view shows, as the app that shows it tells. */
export interface Here {
  piece: UiPiece;
  context: UiContext;
  kernel: string;
  /** Keeps a file the view gives, as the app keeps files: saved or shared. */
  save: (file: Blob, name: string) => Promise<void>;
  /** Opens a web address in the device's browser, outside the app. */
  open: (url: string) => Promise<void>;
  /** Keeps text in the system's clipboard. */
  copy: (text: string) => Promise<void>;
  /** One of the person's chats, chosen in the app's own list under `title`; null if none. */
  chooseChat: (title: string) => Promise<string | null>;
  /** The workspace's people and agents. */
  actors: UiActor[];
  /**
   * The person's words to the session beside the view, written as the app writes them. None
   * where no session is beside it, or for someone who only follows that session.
   */
  write?: (text: string) => Promise<void>;
  /** What changes when the session beside the view has worked. */
  revision?: unknown;
  /** The place is as wide as a phone: one thing at a time. */
  compact?: boolean;
  /** What the page was opened with, each by its name. None outside a page. */
  params?: Record<string, string>;
  /**
   * Goes to a page of an extension, opened with what is given: a step the person can go back
   * from. What is given can be seen, as in an address: nothing secret goes in it.
   */
  go: (
    extension: string,
    page: string,
    params?: Record<string, string>,
  ) => void;
}

/** Where a view shows, with its extension's actions once read: their inputs say what to give. */
export interface Shown extends Here {
  actions?: ExtensionAction[];
}

export const HereContext = createContext<Shown | undefined>(undefined);

function useHere() {
  const here = useContext(HereContext);
  if (!here) throw new Error("This view shows only inside ZeroLux");
  return here;
}

/** An event by its full name: one of the extension's own may be named without it. */
export const eventName = (extension: string, event: string) =>
  event.includes("/") ? event : `${extension}/${event}`;

const actionPath = (here: Here, action: string) =>
  `/ext/${encodeURIComponent(here.piece.extension)}/${encodeURIComponent(action)}`;

/** One of the extension's actions, with the place the view shows in where its input asks. */
export const callAction = (
  here: Here,
  action: string,
  input: Record<string, unknown>,
  schema?: JsonSchema,
) =>
  runAction(
    here.piece.extension,
    action,
    withContext(input, schema, here.context),
    here.kernel,
  );

const inAddress = (
  here: Here,
  input: Record<string, unknown>,
  schema?: JsonSchema,
) =>
  encodeURIComponent(JSON.stringify(withContext(input, schema, here.context)));

/** An action run on a file: the file goes as it is, its input and name in the address. */
export const sendFile = (
  here: Here,
  action: string,
  file: Blob,
  name: string,
  input: Record<string, unknown>,
  schema?: JsonSchema,
) =>
  request<{ result: unknown }>(
    here.kernel,
    `${actionPath(here, action)}/file?input=${inAddress(here, input, schema)}&name=${encodeURIComponent(name)}`,
    file,
  ).then(({ result }) => result);

/** The file an action gives, with the name it gives it. */
export const receiveFile = (
  here: Here,
  action: string,
  input: Record<string, unknown>,
  schema?: JsonSchema,
) =>
  requestFile(
    here.kernel,
    `${actionPath(here, action)}?input=${inAddress(here, input, schema)}`,
  );

/** A web address opened in the device's browser; any other kind is refused. */
export async function openAddress(here: Here, url: string) {
  const { protocol } = new URL(url);
  if (protocol !== "https:" && protocol !== "http:")
    throw new Error(`A view opens only web addresses, not ${protocol}`);
  await here.open(url);
}

/** An action's input schema, so the place is given only where it is asked. */
const schemaOf = (here: Shown, name: string) =>
  here.actions?.find(
    (a) => a.extension === here.piece.extension && a.name === name,
  )?.input;

/** Running something: busy until it ends, and what went wrong, in a sentence. */
function useRunning<A extends unknown[], R>(work: (...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(
    async (...args: A) => {
      setBusy(true);
      setError("");
      try {
        return await work(...args);
      } catch (e) {
        setError(errorMessage(e));
        throw e;
      } finally {
        setBusy(false);
      }
    },
    [work],
  );
  return { busy, error, run };
}

/**
 * Where the view shows: its space, the chat, session or message it shows for, and the name
 * its place gives it, as its panel's tab says it.
 */
export function useSpace() {
  const { piece, context } = useHere();
  return { space: piece.space, context, title: piece.title };
}

/** The workspace's people and agents, by id, name and whether each is a person or an agent. */
export function useActors() {
  return useHere().actors;
}

/**
 * Writes the person's words to the session beside the view, as the app does. None where no
 * session is beside it, or for someone who only follows it: what changes the session's work
 * is theirs who writes in it.
 */
export function useWrite() {
  return useHere().write;
}

/** A value that changes when the session beside the view has worked: what it read is read again. */
export function useRevision() {
  return useHere().revision;
}

/** Whether the place is as wide as a phone: one thing at a time, the rest over it. */
export function useCompact() {
  return useHere().compact ?? false;
}

/**
 * One of the extension's actions, to run from the view: `run` gives its result, or throws
 * what went wrong, kept in `error` too.
 */
export function useAction(name: string) {
  const here = useHere();
  const work = useCallback(
    (input: Record<string, unknown> = {}) =>
      callAction(here, name, input, schemaOf(here, name)),
    [here, name],
  );
  return useRunning(work);
}

/**
 * What an action gives, read when the view shows and when its input changes, and again
 * when notices may have been missed; `reload` reads it again now.
 */
export function useActionResult<T = unknown>(
  name: string,
  input: Record<string, unknown> = {},
) {
  const here = useHere();
  const [state, setState] = useState<{
    data?: T;
    error: string;
    loading: boolean;
  }>({ error: "", loading: true });
  // The input as text, so a new object with the same values reads nothing again.
  const asked = JSON.stringify(input);
  // Read once the actions are known, so the place goes with the first read.
  const known = here.actions !== undefined;
  // Read again when what it reads changes, not when the actions are read again.
  const latest = useRef(here);
  latest.current = here;
  const place = JSON.stringify(here.context);
  // Only the latest read shows: an earlier one that ends later is dropped.
  const reads = useRef(0);
  const reload = useCallback(async () => {
    if (!known) return;
    const at = ++reads.current;
    setState((was) => ({ ...was, loading: true }));
    try {
      const now = latest.current;
      const data = (await callAction(
        now,
        name,
        JSON.parse(asked) as Record<string, unknown>,
        schemaOf(now, name),
      )) as T;
      if (at === reads.current) setState({ data, error: "", loading: false });
    } catch (e) {
      if (at === reads.current)
        setState((was) => ({ ...was, error: errorMessage(e), loading: false }));
    }
    // What the view shows for: read from `latest`, named here so a change reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here.piece.extension, here.kernel, place, name, asked, known]);
  useEffect(() => void reload(), [reload]);
  useEffect(
    () =>
      listenUi((notice) => {
        if (notice.type === "resync") void reload();
      }),
    [reload],
  );
  return { ...state, reload };
}

/** Hears an event an extension publishes: by its full name, or its own by its short one. */
export function useEvent(event: string, handler: () => void) {
  const here = useHere();
  const name = eventName(here.piece.extension, event);
  const handle = useRef(handler);
  handle.current = handler;
  useEffect(
    () =>
      listenUi((notice) => {
        if (notice.type === "extension.event" && notice.event === name)
          handle.current();
      }),
    [name],
  );
}

/** Sends a file to an action, which gets it as `file` beside its input: its result. */
export function useUpload(action: string) {
  const here = useHere();
  const work = useCallback(
    (file: Blob, name: string, input: Record<string, unknown> = {}) =>
      sendFile(here, action, file, name, input, schemaOf(here, action)),
    [here, action],
  );
  const { run, ...rest } = useRunning(work);
  return { upload: run, ...rest };
}

/** Opens a web address in the device's browser, outside the app: a sign-in page, say. */
export function useOpen() {
  const here = useHere();
  return useCallback((url: string) => openAddress(here, url), [here]);
}

const NO_PARAMS: Record<string, string> = {};

/**
 * What the page was opened with, each by its name, as a file's place to open on. Empty
 * outside a page, and in one opened with nothing.
 */
export function useParams() {
  return useHere().params ?? NO_PARAMS;
}

/**
 * Goes to a page of an extension, opened with what is given: `go("aspen.files", "files",
 * { path })`. It is always a step the person can go back from, also towards the page the view
 * is in: a page starts from what it is opened with alone, and does not count on staying as
 * it was after going.
 */
export function useGo() {
  return useHere().go;
}

/** Where a view's words wait, by the view, the place it shows in and the name it gives them. */
export const draftKey = (here: Here, name: string) =>
  `view:${here.kernel}:${here.piece.extension}/${here.piece.name}:${JSON.stringify(here.context)}:${name}`;

/**
 * Words being written in the view and not yet used, as a commit's message: kept as the app
 * keeps a chat's unsent text, so they wait there when the view closes or the app starts again.
 * Setting them to nothing forgets them.
 */
export function useDraft(name: string) {
  const key = draftKey(useHere(), name);
  const [text, setText] = useState(() => draftOf(key));
  useEffect(() => setText(draftOf(key)), [key]);
  const change = useCallback(
    (next: string) => {
      setText(next);
      saveDraft(key, next);
    },
    [key],
  );
  return [text, change] as const;
}

/** Keeps text in the system's clipboard: a path, a link. */
export function useCopy() {
  return useHere().copy;
}

/**
 * One of the person's chats, chosen in the app's own list under a title, as "Share Logo.png
 * in a chat": its id, or null when none is.
 */
export function useChooseChat() {
  return useHere().chooseChat;
}

/** The file an action gives, kept as the app keeps files. */
export function useDownload(action: string) {
  const here = useHere();
  const work = useCallback(
    async (input: Record<string, unknown> = {}) => {
      const { blob, name } = await receiveFile(
        here,
        action,
        input,
        schemaOf(here, action),
      );
      await here.save(blob, name ?? action);
    },
    [here, action],
  );
  const { run, ...rest } = useRunning(work);
  return { download: run, ...rest };
}

/** What a key does: the key as `useShortcuts` names it, and what it runs. */
export type Shortcuts = Record<string, (event: KeyboardEvent) => void>;

/**
 * Keys that work while the view shows, on a computer: `j`, `shift+e`, `mod+enter` (⌘ on a
 * Mac, Ctrl elsewhere), `/`, `escape`. While words are typed only those held with `mod` work.
 * Phones have none.
 */
export function useShortcuts(shortcuts: Shortcuts, enabled = true) {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  useEffect(() => {
    const page = globalThis.document;
    if (!enabled || !page?.addEventListener) return;
    const mac = macKeyboard();
    const listen = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const pressed = pressedName(event, mac);
      if (typingIn(event.target) && !pressed.startsWith("mod+")) return;
      const run = Object.entries(latest.current).find(
        ([keys]) => shortcutName(keys) === pressed,
      )?.[1];
      if (!run) return;
      event.preventDefault();
      run(event);
    };
    page.addEventListener("keydown", listen);
    return () => page.removeEventListener("keydown", listen);
  }, [enabled]);
}

const toasted = new Set<(toast: Toast) => void>();

/** The app hears what views say just happened, to show it: until it stops listening. */
export function listenToasts(listener: (toast: Toast) => void) {
  toasted.add(listener);
  return () => void toasted.delete(listener);
}

const showToast = (toast: Toast) => {
  for (const listener of toasted) listener(toast);
};

/** Says briefly, over the view, what just happened, with one thing to do about it: Undo. */
export function useToast() {
  return showToast;
}
