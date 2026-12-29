import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JsonSchema } from "./action-form";
import { ApiError, errorMessage, kernelUrl, request } from "./client";
import { requestCredential } from "./credentials";
import { runAction, useActions, useExtensions } from "./extensions";
import type { Extension, ExtensionAction } from "./extensions";

/** Where in the clients an extension's piece of interface shows. */
export type UiSpace =
  | "page"
  /** A widget one puts on their home. */
  | "home"
  | "session"
  | "chat"
  | "message"
  | "settings"
  /** A row in the desktop's tray panel. */
  | "tray";

/** An action a view runs, with its input. */
export interface UiAction {
  name: string;
  input: Record<string, unknown>;
}

/** How a piece is drawn. */
type UiView =
  /**
   * Drawn with the app's own components: the view `entry` names in the extension's package,
   * or, without it, the app's own for `<extension>/<name>`.
   */
  | { kind: "native"; entry?: string }
  /** A tree the action returns, drawn again after each action and at `refresh_on`. */
  | { kind: "described"; action: string; refresh_on?: string[] }
  /** As `described`, and the extension sends new trees itself. */
  | { kind: "remote"; action: string; refresh_on?: string[] }
  /** The extension's own page from `ui/`, isolated. */
  | { kind: "web"; entry: string }
  /** In a message's menu: the action runs on the message. */
  | { kind: "action"; action: string };

/** A piece of interface an extension brings into a space. */
export interface UiPiece {
  extension: string;
  space: UiSpace;
  name: string;
  title: string;
  icon?: string;
  view: UiView;
  /**
   * The extension's action that counts what the piece holds, as the files a session changed:
   * it takes the place the piece shows in and gives `{count}`, shown on the piece's entry.
   */
  badge?: string;
}

/** Where a piece shows, as its actions read it. */
export interface UiContext {
  session_id?: string;
  /** With `session_id`: the agent the session belongs to. */
  actor_id?: string;
  conversation_id?: string;
  message_id?: string;
  /** With `session_id`, a message of its record: where it is in the record. */
  at?: number;
}

/** A part of a view an extension describes. */
export type UiNode =
  | { type: "stack"; direction: "row" | "column"; children: UiNode[] }
  | { type: "heading"; text: string }
  | { type: "text"; text: string; tone?: "muted" | "danger" }
  | { type: "markdown"; text: string }
  | { type: "badge"; text: string }
  | { type: "divider" }
  | { type: "empty"; text: string }
  | { type: "image"; src: string; alt: string }
  | {
      type: "list";
      items: {
        title: string;
        subtitle?: string;
        badge?: string;
        action?: UiAction;
      }[];
    }
  | {
      type: "table";
      columns: { key: string; title: string }[];
      rows: Record<string, string>[];
    }
  | {
      type: "button";
      title: string;
      action: UiAction;
      tone?: "primary" | "danger";
      /** Asked before it runs. */
      confirm?: string;
    }
  | {
      type: "form";
      /** The action it runs; its fields come from the action's input. */
      action: string;
      submit: string;
      values: Record<string, unknown>;
    };

class Invalid extends Error {}

/**
 * An extension's view as its parts, checked one by one; or why it can't be drawn, in a
 * sentence. A part the client doesn't know is left out, so a newer extension still shows.
 */
export function validTree(
  json: unknown,
): { tree: UiNode; error?: undefined } | { tree?: undefined; error: string } {
  const record = (value: unknown, what: string) => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      throw new Invalid(`${what} is not an object`);
    return value as Record<string, unknown>;
  };
  const text = (value: unknown, what: string) => {
    if (typeof value !== "string") throw new Invalid(`${what} has no text`);
    return value;
  };
  const optional = (value: unknown, what: string) =>
    value === undefined || value === null ? undefined : text(value, what);
  const list = (value: unknown, what: string) => {
    if (!Array.isArray(value)) throw new Invalid(`${what} is not a list`);
    return value as unknown[];
  };
  const action = (value: unknown, what: string): UiAction => {
    const a = record(value, what);
    return {
      name: text(a.name, `${what}'s name`),
      input: a.input === undefined ? {} : record(a.input, `${what}'s input`),
    };
  };
  const node = (value: unknown): UiNode | undefined => {
    const n = record(value, "a part");
    switch (n.type) {
      case "stack":
        return {
          type: "stack",
          direction: n.direction === "row" ? "row" : "column",
          children: list(n.children, "a stack's children").flatMap(
            (child) => node(child) ?? [],
          ),
        };
      case "heading":
      case "markdown":
      case "badge":
      case "empty":
        return { type: n.type, text: text(n.text, `a ${n.type}`) };
      case "text":
        return {
          type: "text",
          text: text(n.text, "a text"),
          ...(n.tone === "muted" || n.tone === "danger"
            ? { tone: n.tone }
            : {}),
        };
      case "divider":
        return { type: "divider" };
      case "image": {
        const src = text(n.src, "an image's source");
        // Carried inline, as every image in the app: nothing loads from outside.
        if (!src.startsWith("data:image/"))
          throw new Invalid("an image is not carried inline");
        return { type: "image", src, alt: text(n.alt, "an image's alt") };
      }
      case "list":
        return {
          type: "list",
          items: list(n.items, "a list's items").map((value) => {
            const item = record(value, "a list item");
            return {
              title: text(item.title, "a list item"),
              subtitle: optional(item.subtitle, "a list item's subtitle"),
              badge: optional(item.badge, "a list item's badge"),
              action:
                item.action === undefined
                  ? undefined
                  : action(item.action, "a list item's action"),
            };
          }),
        };
      case "table": {
        const columns = list(n.columns, "a table's columns").map((value) => {
          const column = record(value, "a table column");
          return {
            key: text(column.key, "a table column's key"),
            title: text(column.title, "a table column"),
          };
        });
        return {
          type: "table",
          columns,
          rows: list(n.rows, "a table's rows").map((value) => {
            const row = record(value, "a table row");
            return Object.fromEntries(
              columns.map(({ key }) => [
                key,
                row[key] === undefined || row[key] === null
                  ? ""
                  : String(row[key]),
              ]),
            );
          }),
        };
      }
      case "button": {
        const title = text(n.title, "a button");
        return {
          type: "button",
          title,
          action: action(n.action, "a button's action"),
          ...(n.tone === "primary" || n.tone === "danger"
            ? { tone: n.tone }
            : {}),
          ...(n.confirm === true
            ? { confirm: `${title}?` }
            : typeof n.confirm === "string"
              ? { confirm: n.confirm }
              : {}),
        };
      }
      case "form":
        return {
          type: "form",
          action: text(n.action, "a form's action"),
          submit: text(n.submit, "a form's button"),
          values:
            n.values === undefined ? {} : record(n.values, "a form's values"),
        };
      default:
        return undefined;
    }
  };
  try {
    const tree = node(json);
    if (!tree) throw new Invalid("it is no part the app knows");
    return { tree };
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    return { error: `This view can't be shown: ${error.message}.` };
  }
}

/** The pieces the workspace's enabled extensions bring into a space, in their order. */
export const uiPieces = (extensions: Extension[], space: UiSpace): UiPiece[] =>
  extensions
    .filter((extension) => extension.enabled)
    .flatMap((extension) =>
      (extension.contributes?.ui ?? [])
        .filter((piece) => piece.space === space)
        .map((piece) => ({ ...piece, extension: extension.id })),
    );

/** The pieces for a space, read again whenever extensions change. */
export function useUiPieces(
  space: UiSpace,
  kernel = kernelUrl(),
  enabled = true,
) {
  const { extensions } = useExtensions(kernel, enabled);
  return useMemo(() => uiPieces(extensions ?? [], space), [extensions, space]);
}

const keys = (context: UiContext) =>
  Object.entries(context).filter(([, value]) => value !== undefined) as [
    keyof UiContext,
    string,
  ][];

/** An action's input with the place it runs from, where its input asks for it. */
export const withContext = (
  input: Record<string, unknown>,
  schema: JsonSchema | undefined,
  context: UiContext,
) => ({
  ...Object.fromEntries(
    keys(context).filter(([key]) => schema?.properties?.[key] !== undefined),
  ),
  ...input,
});

/** How a piece is known among the others: its extension, then its name. */
export const pieceKey = (piece: Pick<UiPiece, "extension" | "name">) =>
  `${piece.extension}/${piece.name}`;

/**
 * What each piece's `badge` action counts for the place the pieces show in, by `pieceKey`:
 * read when the pieces show, again whenever `revision` changes, as when the session beside
 * them has worked, and again when a piece's extension publishes an event, as after what its
 * own panel did. A piece without one, or whose count cannot be read, has none.
 */
export function usePieceCounts(
  pieces: UiPiece[],
  context: UiContext,
  revision: unknown,
  kernel = kernelUrl(),
) {
  const { actions } = useActions(kernel);
  const [counts, setCounts] = useState<Record<string, number>>({});
  // By what they are, so new objects with the same values read nothing again.
  const place = JSON.stringify(context);
  const counted = JSON.stringify(
    pieces.flatMap((piece) =>
      piece.badge
        ? [
            {
              key: pieceKey(piece),
              extension: piece.extension,
              action: piece.badge,
              // Read once the actions are known, so the place goes where it is asked.
              schema:
                actions?.find(
                  (a) =>
                    a.extension === piece.extension && a.name === piece.badge,
                )?.input ?? null,
            },
          ]
        : [],
    ),
  );
  const known = actions !== undefined;
  // What their extensions say, and notices that may have been missed, ask for a new count.
  const [told, setTold] = useState(0);
  useEffect(() => {
    const theirs = (JSON.parse(counted) as { extension: string }[]).map(
      ({ extension }) => `${extension}/`,
    );
    if (!theirs.length) return;
    return listenUi((notice) => {
      if (
        notice.type === "resync" ||
        (notice.type === "extension.event" &&
          theirs.some((prefix) => notice.event.startsWith(prefix)))
      )
        setTold((was) => was + 1);
    });
  }, [counted]);
  useEffect(() => {
    if (!known) return;
    let current = true;
    const asked = JSON.parse(counted) as {
      key: string;
      extension: string;
      action: string;
      schema: JsonSchema | null;
    }[];
    void Promise.all(
      asked.map(({ key, extension, action, schema }) =>
        runAction(
          extension,
          action,
          withContext({}, schema ?? undefined, JSON.parse(place) as UiContext),
          kernel,
        ).then(
          (result) => [key, (result as { count?: unknown } | null)?.count],
          () => [key, undefined],
        ),
      ),
    ).then((read) => {
      if (current)
        setCounts(
          Object.fromEntries(
            read.filter(([, count]) => typeof count === "number"),
          ) as Record<string, number>,
        );
    });
    return () => {
      current = false;
    };
  }, [counted, place, revision, told, kernel, known]);
  return counts;
}

/** An action's input for a form: what the place fills in is not asked. */
export function withoutContext(
  schema: JsonSchema,
  context: UiContext,
): JsonSchema {
  const known = new Set(keys(context).map(([key]) => key as string));
  if (!schema.properties || !known.size) return schema;
  return {
    ...schema,
    properties: Object.fromEntries(
      Object.entries(schema.properties).filter(([key]) => !known.has(key)),
    ),
    required: schema.required?.filter((key) => !known.has(key)),
  };
}

/** Runs a message's menu piece on the message: its result. */
export const runPieceAction = (
  piece: UiPiece,
  context: UiContext,
  kernel = kernelUrl(),
) =>
  piece.view.kind === "action"
    ? runAction(
        piece.extension,
        piece.view.action,
        { ...context } as Record<string, unknown>,
        kernel,
      )
    : Promise.reject(new Error(`${piece.title} is not an action`));

/**
 * Where a piece's own file is: a web page, or a native view's bundle. The kernel opens the
 * address for an hour, to that extension's `ui/` folder only. A web page is shown isolated,
 * `sandbox="allow-scripts allow-forms"`, never same-origin.
 */
export async function pieceUrl(piece: UiPiece, kernel = kernelUrl()) {
  const entry =
    piece.view.kind === "web" || piece.view.kind === "native"
      ? piece.view.entry
      : undefined;
  if (!entry) throw new Error(`${piece.title} has no file of its own`);
  const { url } = await request<{ url: string }>(
    kernel,
    `/extensions/${encodeURIComponent(piece.extension)}/ui`,
    { entry },
  );
  // Its path is under the workspace's base; on the web without one, it is already the address.
  return kernel && url.startsWith("/")
    ? `${kernel.replace(/\/+$/, "")}${url}`
    : url;
}

/** The app's answer to a web piece, as JSON-RPC. */
interface BridgeReply {
  jsonrpc: "2.0";
  id: string | number;
  result?: unknown;
  error?: { code: number; message: string };
}

/**
 * A web piece's request to the app, as MCP Apps ask: `tools/call {name, arguments}` runs one
 * of its extension's actions. The JSON-RPC reply to post back, or nothing for a message
 * that asks nothing.
 */
export async function answerBridge(
  message: unknown,
  call: (name: string, input: Record<string, unknown>) => Promise<unknown>,
): Promise<BridgeReply | undefined> {
  if (typeof message !== "object" || message === null) return undefined;
  const { id, method, params } = message as {
    id?: string | number;
    method?: unknown;
    params?: { name?: unknown; arguments?: unknown };
  };
  if (id === undefined) return undefined;
  const reply = (
    body: Pick<BridgeReply, "result"> | Pick<BridgeReply, "error">,
  ): BridgeReply => ({ jsonrpc: "2.0", id, ...body });
  if (method !== "tools/call" || typeof params?.name !== "string")
    return reply({
      error: { code: -32601, message: "Only tools/call is known" },
    });
  const input =
    typeof params.arguments === "object" && params.arguments !== null
      ? (params.arguments as Record<string, unknown>)
      : {};
  try {
    return reply({ result: await call(params.name, input) });
  } catch (error) {
    return reply({ error: { code: -32000, message: errorMessage(error) } });
  }
}

/** What an action gave back, whole, in words. */
export function resultLine(value: unknown) {
  if (value === undefined || value === null || value === "") return "Done";
  // An answer that says something in words says it in `text` or `message`.
  const said =
    typeof value === "object"
      ? [
          (value as { text?: unknown }).text,
          (value as { message?: unknown }).message,
        ].find(
          (words): words is string => typeof words === "string" && words !== "",
        )
      : undefined;
  return said ?? (typeof value === "string" ? value : JSON.stringify(value));
}

/** An extension's event, by its full name, or a new tree it sends for one of its views. */
export type UiNotice =
  | { type: "extension.event"; event: string }
  | {
      type: "extension.view";
      extension: string;
      name: string;
      context: UiContext;
      tree: unknown;
    };

const listeners = new Set<(notice: UiNotice | { type: "resync" }) => void>();

/**
 * Hears every extension's event and tree, and `resync` when notices may have been missed:
 * what an interface reads must be read again. It stops when the returned function is called.
 */
export function listenUi(
  listen: (notice: UiNotice | { type: "resync" }) => void,
) {
  listeners.add(listen);
  return () => void listeners.delete(listen);
}

interface ExtensionResult {
  key: string;
  data?: unknown;
  failed?: string;
}

// A home and its widgets can show the same action at once. Keep its result
// only while shown and coalesce changes that arrived during a read.
const activeReads = new Map<string, ReturnType<typeof extensionRead>>();

function extensionRead(key: string) {
  const [kernel, extension, action, input] = JSON.parse(key) as [
    string,
    string,
    string,
    Record<string, unknown>,
    string | null,
  ];
  const readers = new Set<(value: ExtensionResult) => void>();
  const controller = new AbortController();
  let current: ExtensionResult = { key };
  let busy = false;
  let changed = false;
  const again = async () => {
    if (busy) {
      changed = true;
      return;
    }
    busy = true;
    do {
      changed = false;
      try {
        const data = await runAction(
          extension,
          action,
          input,
          kernel,
          controller.signal,
        );
        current = { key, data };
      } catch (error) {
        const denied =
          error instanceof ApiError && [401, 403, 404].includes(error.status);
        current = {
          key,
          data: denied ? undefined : current.data,
          failed: errorMessage(error),
        };
      }
      if (!changed) readers.forEach((show) => show(current));
    } while (changed && readers.size);
    busy = false;
  };
  const stop = listenUi((notice) => {
    if (
      notice.type === "resync" ||
      (notice.type === "extension.event" &&
        notice.event === `${extension}/changed`)
    )
      void again();
  });
  return {
    again,
    watch(show: (value: ExtensionResult) => void) {
      readers.add(show);
      if (readers.size === 1) void again();
      else show(current);
      return () => {
        readers.delete(show);
        if (readers.size) return;
        stop();
        controller.abort();
        activeReads.delete(key);
      };
    },
  };
}

/**
 * What an action of an extension reads, for a view of the app's own: read again when the
 * extension says something changed there, and as asked. `failed` says why it could not be
 * read. A temporary failure keeps the last result, a loss of access clears it.
 */
export function useExtensionRead<T>(
  extension: string,
  action: string,
  input: Record<string, unknown>,
  kernel = kernelUrl(),
) {
  const [state, show] = useState<ExtensionResult>();
  const key = JSON.stringify([
    kernel,
    extension,
    action,
    input,
    requestCredential(kernel)?.account,
  ]);
  useEffect(() => {
    const read = activeReads.get(key) ?? extensionRead(key);
    activeReads.set(key, read);
    return read.watch(show);
  }, [key]);
  const again = useCallback(() => void activeReads.get(key)?.again(), [key]);
  const current = state?.key === key ? state : undefined;
  return {
    data: current?.data as T | undefined,
    failed: current?.failed,
    again,
  };
}

/** Every shown view hears an extension's event or tree. */
export function uiNotice(notice: UiNotice) {
  listeners.forEach((listen) => listen(notice));
}

/**
 * Every shown view reads its tree again: notices may have been missed while the app was
 * away, or the extensions changed.
 */
export function uiResync() {
  listeners.forEach((listen) => listen({ type: "resync" }));
}

const sameContext = (a: UiContext, b: UiContext) =>
  (a.session_id ?? "") === (b.session_id ?? "") &&
  (a.conversation_id ?? "") === (b.conversation_id ?? "") &&
  (a.message_id ?? "") === (b.message_id ?? "");

/**
 * A described or remote view where it shows: its tree, read by running its action with the
 * place it shows in, and read again after each action it runs and at its `refresh_on`
 * events; a remote one also takes the trees its extension sends.
 */
export function useExtensionView(
  piece: UiPiece,
  context: UiContext,
  kernel = kernelUrl(),
) {
  const { actions } = useActions(kernel);
  const [state, setState] = useState<{
    tree?: UiNode;
    error: string;
    loading: boolean;
  }>({ error: "", loading: true });
  const view = piece.view;
  const action =
    view.kind === "described" || view.kind === "remote"
      ? view.action
      : undefined;
  const refreshOn =
    view.kind === "described" || view.kind === "remote"
      ? (view.refresh_on ?? [])
      : [];
  // The place as text, so a new object for the same place reads nothing again.
  const place = JSON.stringify(context);
  const schemaOf = useCallback(
    (name: string) =>
      actions?.find(
        (a: ExtensionAction) =>
          a.extension === piece.extension && a.name === name,
      )?.input,
    [actions, piece.extension],
  );
  // Only the latest read draws: an earlier one that ends later is dropped.
  const reads = useRef(0);
  const read = useCallback(async () => {
    if (!action) return;
    const at = ++reads.current;
    setState((was) => ({ ...was, loading: true }));
    try {
      const result = await runAction(
        piece.extension,
        action,
        JSON.parse(place) as UiContext as Record<string, unknown>,
        kernel,
      );
      if (at !== reads.current) return;
      const valid = validTree(result);
      setState({ tree: valid.tree, error: valid.error ?? "", loading: false });
    } catch (error) {
      if (at !== reads.current) return;
      setState((was) => ({
        ...was,
        error: errorMessage(error),
        loading: false,
      }));
    }
  }, [piece.extension, action, place, kernel]);
  useEffect(() => void read(), [read]);
  const events = refreshOn.join("\n");
  useEffect(() => {
    const listen = (notice: UiNotice | { type: "resync" }) => {
      if (notice.type === "resync") return void read();
      if (notice.type === "extension.event") {
        if (events.split("\n").includes(notice.event)) void read();
        return;
      }
      if (
        view.kind === "remote" &&
        notice.extension === piece.extension &&
        notice.name === piece.name &&
        sameContext(notice.context ?? {}, JSON.parse(place) as UiContext)
      ) {
        ++reads.current;
        const valid = validTree(notice.tree);
        setState({
          tree: valid.tree,
          error: valid.error ?? "",
          loading: false,
        });
      }
    };
    listeners.add(listen);
    return () => void listeners.delete(listen);
  }, [events, read, view.kind, piece.extension, piece.name, place]);
  /** Runs one of the extension's actions from the view, then draws it again: its result. */
  const run = useCallback(
    async (name: string, input: Record<string, unknown> = {}) => {
      const result = await runAction(
        piece.extension,
        name,
        withContext(input, schemaOf(name), JSON.parse(place) as UiContext),
        kernel,
      );
      void read();
      return result;
    },
    [piece.extension, schemaOf, place, kernel, read],
  );
  return { ...state, run, schemaOf };
}
