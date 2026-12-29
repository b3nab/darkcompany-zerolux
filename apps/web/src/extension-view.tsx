import * as React from "react";
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentType, ReactNode } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { EllipsisIcon } from "lucide-react";
import { useLocation, useParams } from "react-router";
import {
  answerBridge,
  errorMessage,
  kernelUrl,
  pieceUrl,
  resultLine,
  runPieceAction,
  useExtensionView,
  useExtensions,
  useUiPieces,
  withoutContext,
} from "@zerolux/chat";
import type { UiContext, UiNode, UiPiece } from "@zerolux/chat";
import { moduleHost, UiSpace, uiModule } from "@zerolux/ui/host";
import { cn } from "cn";
import { ActionForm } from "./ActionForm";
import { extensionUiAddress, openLink } from "./desktop";
import { useChatChooser } from "./chat-chooser";
import { MD, useMedia } from "./media";
import { pageAddress } from "./routes";
import { lucideIcon, UiActors, uiComponents } from "./native-ui";
import { saveFile } from "@/components/file";
import { MessageText } from "@/components/message-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";

/** A piece's icon by its Lucide name. */
export const pieceIcon = (piece: UiPiece) => lucideIcon(piece.icon);

/** The app's own components for native pieces with no entry of their own, by `<extension>/<name>`. */
export const nativeViews: Record<
  string,
  ComponentType<{ context: UiContext }>
> = {};

type Run = (name: string, input: Record<string, unknown>) => void;

/** One part of a view an extension describes, drawn with the app's components. */
export function Part({
  node,
  run,
  busy,
  form,
}: {
  node: UiNode;
  run: Run;
  busy: boolean;
  form: (node: Extract<UiNode, { type: "form" }>) => ReactNode;
}) {
  const parts = (children: UiNode[]) =>
    children.map((child, i) => (
      <Part key={i} node={child} run={run} busy={busy} form={form} />
    ));
  switch (node.type) {
    case "stack":
      return (
        <div
          className={cn(
            "flex gap-3",
            node.direction === "row"
              ? "flex-row flex-wrap items-center"
              : "flex-col",
          )}
        >
          {parts(node.children)}
        </div>
      );
    case "heading":
      return <h3 className="text-sm font-medium">{node.text}</h3>;
    case "text":
      return (
        <p
          className={cn(
            "text-sm",
            node.tone === "muted" && "text-muted-foreground",
            node.tone === "danger" && "text-destructive",
          )}
        >
          {node.text}
        </p>
      );
    case "markdown":
      return <MessageText text={node.text} />;
    case "badge":
      return (
        <Badge variant="outline" className="self-start">
          {node.text}
        </Badge>
      );
    case "divider":
      return <Separator />;
    case "empty":
      return <p className="text-sm text-muted-foreground">{node.text}</p>;
    case "image":
      return (
        <img
          src={node.src}
          alt={node.alt}
          className="max-h-80 max-w-full rounded-md border object-contain"
        />
      );
    case "list":
      return (
        <ul className="flex flex-col divide-y rounded-md border">
          {node.items.map((item, i) => {
            const body = (
              <>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{item.title}</span>
                  {item.subtitle && (
                    <span className="truncate text-xs text-muted-foreground">
                      {item.subtitle}
                    </span>
                  )}
                </span>
                {item.badge && <Badge variant="outline">{item.badge}</Badge>}
              </>
            );
            const action = item.action;
            return (
              <li key={i}>
                {action ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(action.name, action.input)}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-accent disabled:opacity-60"
                  >
                    {body}
                  </button>
                ) : (
                  <div className="flex items-center gap-3 px-3 py-2">
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      );
    case "table":
      return (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                {node.columns.map((column) => (
                  <th key={column.key} className="px-3 py-2 font-medium">
                    {column.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {node.rows.map((row, i) => (
                <tr key={i}>
                  {node.columns.map((column) => (
                    <td key={column.key} className="px-3 py-2">
                      {row[column.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "button":
      return (
        <ConfirmButton
          title={node.title}
          tone={node.tone}
          confirm={node.confirm}
          busy={busy}
          go={() => run(node.action.name, node.action.input)}
        />
      );
    case "form":
      return form(node);
  }
}

/** A button that asks first when it has a question. */
function ConfirmButton({
  title,
  tone,
  confirm,
  busy,
  go,
}: {
  title: string;
  tone?: "primary" | "danger";
  confirm?: string;
  busy: boolean;
  go: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const variant =
    tone === "danger"
      ? "destructive"
      : tone === "primary"
        ? "default"
        : "outline";
  if (asking)
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-md bg-attention/10 p-2">
        <span className="text-sm">{confirm}</span>
        <Button
          size="sm"
          variant={variant}
          disabled={busy}
          onClick={() => {
            setAsking(false);
            go();
          }}
        >
          {title}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAsking(false)}>
          Cancel
        </Button>
      </div>
    );
  return (
    <Button
      size="sm"
      variant={variant}
      disabled={busy}
      className="self-start"
      onClick={() => (confirm ? setAsking(true) : go())}
    >
      {title}
    </Button>
  );
}

/** A described or remote view: its tree, drawn again after each action it runs. */
function DescribedView({
  piece,
  context,
}: {
  piece: UiPiece;
  context: UiContext;
}) {
  const view = useExtensionView(piece, context);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  // A form starts empty again once its action is done.
  const [done, setDone] = useState(0);
  const run: Run = (name, input) => {
    setBusy(true);
    setFailed("");
    void view
      .run(name, input)
      .then(() => setDone((count) => count + 1))
      .catch((error: unknown) => setFailed(errorMessage(error)))
      .finally(() => setBusy(false));
  };
  const error = failed || view.error;
  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {view.tree ? (
        <Part
          node={view.tree}
          run={run}
          busy={busy}
          form={(node) => {
            const schema = view.schemaOf(node.action);
            return (
              <ActionForm
                key={done}
                schema={schema && withoutContext(schema, context)}
                value={node.values}
                submit={node.submit}
                busy={busy}
                run={(input) => run(node.action, input)}
              />
            );
          }}
        />
      ) : (
        view.loading && (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )
      )}
    </div>
  );
}

/**
 * An extension's own page from its `ui/` folder, isolated in a frame with no access to this
 * app's origin. It runs the extension's actions by asking, as MCP Apps do: JSON-RPC over
 * `postMessage`, answered as every client answers it.
 */
function WebView({ piece, context }: { piece: UiPiece; context: UiContext }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { run } = useExtensionView(piece, context);
  const opened = usePieceAddress(piece);
  useEffect(() => {
    const listen = async (event: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (!own || event.source !== own) return;
      const reply = await answerBridge(event.data, run);
      // The page has no origin of its own to name.
      if (reply) own.postMessage(reply, "*");
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [run]);
  if (opened?.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {opened.error}
      </p>
    );
  if (!opened?.url)
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <iframe
      ref={frame}
      title={piece.title}
      sandbox="allow-scripts allow-forms"
      src={opened.url}
      className="min-h-96 w-full flex-1 rounded-md border bg-background"
    />
  );
}

/**
 * Where a web or native piece opens, asked again only when its extension changes: opened anew,
 * a page or view starts over, and what was typed in it would go.
 */
function usePieceAddress(piece: UiPiece) {
  const { extensions } = useExtensions();
  const revision = extensions?.find(
    (one) => one.id === piece.extension,
  )?.updated_at;
  const entry = "entry" in piece.view ? piece.view.entry : undefined;
  const [opened, setOpened] = useState<{ url?: string; error?: string }>();
  useEffect(() => {
    if (revision === undefined) return;
    let live = true;
    pieceUrl(piece).then(
      (url) => live && setOpened({ url: extensionUiAddress(url) }),
      (error: unknown) => live && setOpened({ error: errorMessage(error) }),
    );
    return () => {
      live = false;
    };
    // The piece is read for what it names, not for being a new object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [piece.extension, entry, revision]);
  return opened;
}

/** What a view's bundle may ask for, and each view by the address its bundle ran from. */
const views = moduleHost(
  {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "@zerolux/ui": uiModule(uiComponents),
  },
  () => (document.currentScript as HTMLScriptElement | null)?.src,
);
const loading = new Map<string, Promise<ComponentType>>();

/** An extension's bundle, run once per address as a script of its own: the view it defines. */
function loadView(address: string) {
  let loaded = loading.get(address);
  if (!loaded) {
    loaded = new Promise<ComponentType>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = address;
      script.onload = () => {
        const view = views.view(script.src);
        if (view) resolve(view);
        else reject(new Error("The extension's view did not load"));
      };
      script.onerror = () =>
        reject(new Error("The extension's view could not be loaded"));
      document.head.append(script);
    });
    loaded.catch(() => loading.delete(address));
    loading.set(address, loaded);
  }
  return loaded;
}

/** A view that breaks says why in its place; the rest of the app goes on. */
class ViewBoundary extends Component<
  { children: ReactNode },
  { error?: string }
> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: errorMessage(error) };
  }
  render() {
    return this.state.error ? (
      <p role="alert" className="text-sm text-destructive">
        {this.state.error}
      </p>
    ) : (
      this.props.children
    );
  }
}

/** Text a view copies, in the system's clipboard. */
const copyText = (text: string) => navigator.clipboard.writeText(text);

/**
 * Goes to an address of the app's, for a view that goes to a page: the window's own way
 * there, or the tray's, which opens the window on it.
 */
export const PageGo = createContext<(address: string) => void>(() => {});

/** The session a view shows beside: how its person writes to it, and what changes as it works. */
interface Beside {
  /** None for someone who only follows the session. */
  write?: (text: string) => Promise<void>;
  revision?: unknown;
}

function NativeView({
  piece,
  context,
  beside,
  search = "",
}: {
  piece: UiPiece;
  context: UiContext;
  beside?: Beside;
  search?: string;
}) {
  const opened = usePieceAddress(piece);
  // What its address says besides the page: the same words give the same object.
  const params = useMemo(
    () => Object.fromEntries(new URLSearchParams(search)),
    [search],
  );
  const goTo = useContext(PageGo);
  const go = useCallback(
    (extension: string, name: string, given?: Record<string, string>) =>
      goTo(pageAddress(extension, name, given)),
    [goTo],
  );
  // A narrow panel in a wide window has the same room as a phone. Match Split's @2xl.
  const windowWide = useMedia(MD);
  const [compact, setCompact] = useState(!windowWide);
  const measure = useCallback((element: HTMLDivElement | null) => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width;
      if (width)
        setCompact(
          width <
            42 *
              (parseFloat(
                getComputedStyle(document.documentElement).fontSize,
              ) || 16),
        );
    });
    seen.observe(element);
    return () => seen.disconnect();
  }, []);
  const actors = useContext(UiActors);
  const [chooseChat, chooser] = useChatChooser();
  const [loaded, setLoaded] = useState<{
    View?: ComponentType;
    error?: string;
  }>();
  useEffect(() => {
    if (!opened?.url) return;
    let live = true;
    loadView(opened.url).then(
      (View) => live && setLoaded({ View }),
      (error: unknown) => live && setLoaded({ error: errorMessage(error) }),
    );
    return () => {
      live = false;
    };
  }, [opened?.url]);
  const error = opened?.error ?? loaded?.error;
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  if (!loaded?.View)
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  const View = loaded.View;
  return (
    <UiSpace
      piece={piece}
      context={context}
      kernel={kernelUrl()}
      save={saveFile}
      open={openLink}
      copy={copyText}
      chooseChat={chooseChat}
      actors={actors}
      write={beside?.write}
      revision={beside?.revision}
      compact={compact}
      params={params}
      go={go}
    >
      <div
        ref={measure}
        className="flex min-w-0 flex-col gap-3 has-[[data-screen]]:min-h-0 has-[[data-screen]]:flex-1"
      >
        <ViewBoundary>
          <View />
        </ViewBoundary>
      </div>
      {chooser}
    </UiSpace>
  );
}

/** A piece of an extension's interface where it shows, drawn the way it says. */
export function ExtensionView({
  piece,
  context,
  beside,
  search,
}: {
  piece: UiPiece;
  context: UiContext;
  beside?: Beside;
  /** A page's own: what its address says besides the page, as `?location=…`. */
  search?: string;
}) {
  const kind = piece.view.kind;
  if (kind === "native") {
    // From the extension's package; without an entry, the app's own component for it.
    if (piece.view.entry)
      return (
        <NativeView
          piece={piece}
          context={context}
          beside={beside}
          search={search}
        />
      );
    const Native = nativeViews[`${piece.extension}/${piece.name}`];
    return Native ? <Native context={context} /> : null;
  }
  if (kind === "web") return <WebView piece={piece} context={context} />;
  if (kind === "described" || kind === "remote")
    return <DescribedView piece={piece} context={context} />;
  return null;
}

/**
 * A page an extension brings, found by its address: `/x/<extension>/<name>`. One drawn as a
 * screen (a Page or a Split) takes the whole window, as the app's own; any other reads in a
 * column under its title.
 */
export function ExtensionPage() {
  const { extension, name } = useParams();
  const { search } = useLocation();
  const piece = useUiPieces("page").find(
    (one) => one.extension === extension && one.name === name,
  );
  return <PageBody piece={piece} search={search} />;
}

/** An extension's page as it reads in its place; none found, it says so. */
export function PageBody({
  piece,
  search,
}: {
  piece?: UiPiece;
  /** What its address says besides the page. */
  search?: string;
}) {
  return (
    <div className="group/host flex min-h-0 flex-1 flex-col overflow-y-auto has-[[data-screen]]:overflow-hidden">
      <div className="mx-auto flex w-full max-w-295 flex-col gap-6 px-4 pt-7 pb-14 group-has-[[data-screen]]/host:min-h-0 group-has-[[data-screen]]/host:max-w-none group-has-[[data-screen]]/host:flex-1 group-has-[[data-screen]]/host:p-0 md:px-7">
        {piece ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight group-has-[[data-screen]]/host:hidden">
              {piece.title}
            </h1>
            <ExtensionView piece={piece} context={{}} search={search} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No such page.</p>
        )}
      </div>
    </div>
  );
}

/**
 * A message's menu of what extensions do with it, a chat's or a session's: an action runs on
 * the message, its result in a line; a view of the extension's opens about it, as a form.
 */
export function MessageActions({
  pieces,
  context,
}: {
  pieces: UiPiece[];
  context: UiContext;
}) {
  const [running, setRunning] = useState(false);
  const [line, setLine] = useState<{ text: string; failed: boolean }>();
  // The view opened last, anew each time it is chosen.
  const [opened, setOpened] = useState<{ piece: UiPiece; round: number }>();
  if (!pieces.length) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={running}
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Message actions"
              title="Message actions"
              className="text-faint opacity-0 transition-opacity group-hover/message:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          {pieces.map((piece) => {
            const Icon = pieceIcon(piece);
            return (
              <DropdownMenuItem
                key={`${piece.extension}/${piece.name}`}
                onClick={() => {
                  if (piece.view.kind === "native")
                    return setOpened({
                      piece,
                      round: (opened?.round ?? 0) + 1,
                    });
                  setRunning(true);
                  setLine(undefined);
                  runPieceAction(piece, context)
                    .then(
                      (result) =>
                        setLine({ text: resultLine(result), failed: false }),
                      (error: unknown) =>
                        setLine({ text: errorMessage(error), failed: true }),
                    )
                    .finally(() => setRunning(false));
                }}
              >
                <Icon />
                {piece.title}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {line && (
        <p
          role={line.failed ? "alert" : "status"}
          className={cn(
            "basis-full text-xs",
            line.failed ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {line.text}
        </p>
      )}
      {opened && (
        <ExtensionView
          key={opened.round}
          piece={opened.piece}
          context={context}
        />
      )}
    </>
  );
}
