import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useParams } from "react-router";
import { Attach } from "./attach";
import { PageBody } from "./extension-view";
import { PageFrame } from "./native-ui";
import { Touched, pageSection } from "./shell";
import { useWritten } from "./written";

/** A page the host draws once, by its section: its name and what it draws. */
export interface HostedPage {
  section: string;
  title: string;
  view: ReactNode;
}

/** The nodes a page is drawn into: the view, and its Split's list. */
interface Nodes {
  view: HTMLDivElement;
  list: HTMLDivElement;
}

const node = () => {
  const div = document.createElement("div");
  div.className = "flex min-h-0 min-w-0 flex-1 flex-col";
  return div;
};

/** The pages' places, and which page draws a Split; their changes draw the host again. */
function useBook() {
  const [version, bump] = useReducer((count: number) => count + 1, 0);
  const [book] = useState(() => {
    const nodes = new Map<string, Nodes>();
    const places = new Map<string, symbol[]>();
    const splits = new Map<string, number>();
    const registers = new Map<string, () => () => void>();
    return {
      nodes: (section: string) => {
        let made = nodes.get(section);
        if (!made) nodes.set(section, (made = { view: node(), list: node() }));
        return made;
      },
      forget: (keep: string[]) => {
        for (const section of nodes.keys())
          if (!keep.includes(section)) nodes.delete(section);
      },
      /** A tab's place for the page: the last one shown or touched has it. */
      place: (section: string, id: symbol) => {
        places.set(section, [...(places.get(section) ?? []), id]);
        bump();
        return () => {
          const left = places.get(section)?.filter((one) => one !== id) ?? [];
          if (left.length) places.set(section, left);
          else places.delete(section);
          bump();
        };
      },
      front: (section: string, id: symbol) => {
        const list = places.get(section) ?? [];
        if (!list.includes(id) || list.at(-1) === id) return;
        places.set(section, [...list.filter((one) => one !== id), id]);
        bump();
      },
      placed: (section: string) => places.get(section)?.at(-1),
      split: (section: string) => {
        let register = registers.get(section);
        if (!register)
          registers.set(
            section,
            (register = () => {
              splits.set(section, (splits.get(section) ?? 0) + 1);
              bump();
              return () => {
                splits.set(section, (splits.get(section) ?? 1) - 1);
                bump();
              };
            }),
          );
        return register;
      },
      splits: (section: string) => (splits.get(section) ?? 0) > 0,
    };
  });
  return { book, version };
}

type Book = ReturnType<typeof useBook>["book"];

const Host = createContext<
  | {
      book: Book;
      pages: HostedPage[];
      columned: (section: string) => boolean;
      version: number;
    }
  | undefined
>(undefined);

/** Each page's frame for its Split, the same while nothing in it changes. */
function useFrames(book: Book, columned: (section: string) => boolean) {
  const kept = useRef(new Map<string, PageFrame>());
  return (section: string) => {
    const list = book.nodes(section).list;
    const was = kept.current.get(section);
    const held = columned(section);
    if (was?.list === list && was.columned === held) return was;
    const frame = { list, columned: held, split: book.split(section) };
    kept.current.set(section, frame);
    return frame;
  };
}

/**
 * Draws each page in use once, whatever shows it: its tab, by a `PagePlace`, and the first
 * column, by a `PageColumn`, which holds its Split's list while `columned` says the column
 * shows it; otherwise the Split draws its list in the page. A page whose tab is not shown is
 * drawn out of sight, its list still in the column. Its state is one, wherever its parts are.
 */
export function PageHost({
  pages,
  columned,
  children,
}: {
  /** The pages in use: a tab is open on them, or the column shows or holds their list. */
  pages: HostedPage[];
  /** Whether the first column shows a page's list. */
  columned: (section: string) => boolean;
  children: ReactNode;
}) {
  const { book, version } = useBook();
  const frame = useFrames(book, columned);
  const sections = pages.map((page) => page.section);
  useEffect(() => book.forget(sections));
  const host = useMemo(
    () => ({ book, pages, columned, version }),
    [book, pages, columned, version],
  );
  return (
    <Host.Provider value={host}>
      {children}
      {pages.map(({ section, view }) =>
        createPortal(
          <PageFrame.Provider key={section} value={frame(section)}>
            {view}
          </PageFrame.Provider>,
          book.nodes(section).view,
          section,
        ),
      )}
      <div hidden>
        {pages.map(
          ({ section }) =>
            !book.placed(section) && (
              <Attach key={section} node={book.nodes(section).view} />
            ),
        )}
      </div>
    </Host.Provider>
  );
}

/**
 * A page's place in a tab: the page is drawn here when this is its last place shown or
 * touched. What happens in it reaches the tab as if drawn in it.
 */
export function PagePlace({
  section,
  missing,
}: {
  section: string;
  /** What shows for a page the host does not draw. */
  missing?: ReactNode;
}) {
  const host = useContext(Host);
  const touched = useContext(Touched);
  const written = useWritten();
  const tab = useRef({ touched, written });
  tab.current = { touched, written };
  const at = useRef<HTMLDivElement>(null);
  const [id] = useState(() => Symbol(section));
  const book = host?.book;
  const hosted = !!host?.pages.some((page) => page.section === section);
  useLayoutEffect(
    () => (hosted ? book?.place(section, id) : undefined),
    [book, section, id, hosted],
  );
  // Heard as the page does, not as the app's tree: the page is drawn from the host.
  useEffect(() => {
    const here = at.current;
    if (!here || !book) return;
    const front = () => book.front(section, id);
    const touch = () => {
      front();
      tab.current.touched();
    };
    const written = () => tab.current.written();
    here.addEventListener("pointerdown", touch, true);
    here.addEventListener("focusin", front);
    for (const kind of ["input", "paste", "drop"])
      here.addEventListener(kind, written);
    return () => {
      here.removeEventListener("pointerdown", touch, true);
      here.removeEventListener("focusin", front);
      for (const kind of ["input", "paste", "drop"])
        here.removeEventListener(kind, written);
    };
  }, [book, section, id, hosted]);
  if (!host || !hosted) return <>{missing}</>;
  return (
    <div ref={at} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {host.book.placed(section) === id && (
        <Attach node={host.book.nodes(section).view} />
      )}
    </div>
  );
}

/** An extension's page at its address, drawn by the host. */
export function ExtensionPlace() {
  const { extension, name } = useParams();
  return (
    <PagePlace
      section={pageSection(extension!, name!)}
      missing={<PageBody />}
    />
  );
}

/**
 * A page's list in the first column: its Split's, with the Split's label and actions on top;
 * a page without one, only its name. A click in it opens the page, as a list's row opens its
 * own; `open` does it.
 */
export function PageColumn({
  section,
  open,
}: {
  section: string;
  open: () => void;
}) {
  const host = useContext(Host);
  const at = useRef<HTMLDivElement>(null);
  const opens = useRef(open);
  opens.current = open;
  const page = host?.pages.find((one) => one.section === section);
  // Heard as the list does: it is drawn from the host.
  useEffect(() => {
    const here = at.current;
    if (!here) return;
    const click = () => opens.current();
    here.addEventListener("click", click, true);
    return () => here.removeEventListener("click", click, true);
  }, [!!page]);
  if (!host || !page) return null;
  const split = host.book.splits(section);
  return (
    <div ref={at} className="flex min-h-0 flex-1 flex-col">
      {split && host.columned(section) ? (
        <Attach node={host.book.nodes(section).list} />
      ) : (
        <header className="flex items-center px-4 pt-4 pb-3">
          <h2 className="truncate text-lg font-semibold tracking-tight">
            {page.title}
          </h2>
        </header>
      )}
    </div>
  );
}
