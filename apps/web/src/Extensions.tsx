import { WithMenu } from "./native-menus";
import type { MenuEntry } from "@zerolux/ui";
import { FolderInput } from "./folder-input";
import { useContext, useState } from "react";
import { Link, Route, Routes, useNavigate, useParams } from "react-router";
import {
  ChevronRightIcon,
  EllipsisIcon,
  FlaskConicalIcon,
  LibraryIcon,
  SearchIcon,
} from "lucide-react";
import {
  enableExtension,
  extensionGroups,
  disableExtension,
  loadExtensionFolder,
  offerAction,
  offerFor,
  proposer,
  removeExtension,
  useExtensions,
  useMarketplace,
} from "@zerolux/chat";
import type {
  Chat,
  ChatSession,
  Extension,
  Marketplace,
  MarketplaceOffer,
  Perform,
} from "@zerolux/chat";
import {
  ConsentDialog,
  ExtensionIcon,
  partNames,
  UpdatesDialog,
} from "./extension-bits";
import type { Consent } from "./extension-bits";
import { ExtensionPage } from "./extension-page";
import { MadeHere, MakeExtension, Offers, Shelf } from "./ExtensionShelf";
import { useMe } from "./AuthGate";
import { UiActors } from "./native-ui";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "cn";

type Act = (operation: () => Promise<unknown>) => void;

const spaceWords: Record<string, (titles: string[]) => string> = {
  page: (titles) => `${titles.join(" and ")} in the bar`,
  session: () => "beside sessions",
  chat: () => "beside chats",
  message: () => "on messages",
  settings: () => "in the settings",
};
/** Where one finds what an extension brings, in the order one meets it. */
function whereOf(extension: Extension) {
  const pieces = extension.contributes?.ui ?? [];
  return Object.entries(spaceWords)
    .flatMap(([space, words]) => {
      const here = pieces.filter((piece) => piece.space === space);
      return here.length ? [words(here.map((piece) => piece.title))] : [];
    })
    .join(", ")
    .replace(/^./, (first) => first.toUpperCase());
}

const line =
  "flex min-h-16 items-center gap-3.5 rounded-lg px-3 transition-colors hover:bg-accent";

/** An installed extension: what it is, where it shows, and whether it is on; it opens its page. */
function Row({
  extension,
  offer,
  owns,
  busy,
  act,
  consent,
}: {
  extension: Extension;
  offer?: MarketplaceOffer;
  owns: boolean;
  busy: boolean;
  act: Act;
  consent: (consent: Consent) => void;
}) {
  const update = !!offer && offerAction(offer) === "update";
  const navigate = useNavigate();
  const page = `/extensions/${encodeURIComponent(extension.id)}`;
  const where = whereOf(extension);
  // A right click does what its buttons do, and opens it; Remove asks on its page.
  const menu: MenuEntry[] = [
    { title: "Open", icon: "panel-right-open", onPress: () => navigate(page) },
    ...(owns
      ? ([
          { divider: true },
          ...(update
            ? [
                {
                  title: "Update…",
                  icon: "arrow-up-circle",
                  onPress: () =>
                    consent({ offer: offer!, installed: extension }),
                },
              ]
            : []),
          ...(extension.dev
            ? [
                {
                  title: "Load again",
                  icon: "rotate-cw",
                  disabled: busy,
                  onPress: () =>
                    act(() => loadExtensionFolder(extension.source)),
                },
              ]
            : []),
        ] as MenuEntry[])
      : []),
  ];
  return (
    <WithMenu entries={menu} render={<li className={line} />}>
      <Link
        to={page}
        aria-label={extension.name}
        className="flex min-w-0 flex-1 items-center gap-3.5 py-2"
      >
        <ExtensionIcon id={extension.id} extension={extension} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[14px] font-medium">
            {extension.name}
          </span>
          <span
            className={cn(
              "truncate text-[13px] text-muted-foreground",
              extension.error && "text-destructive",
            )}
          >
            {extension.error ?? extension.description}
          </span>
        </span>
        <span className="hidden w-64 shrink-0 truncate text-[13px] text-faint @3xl:block">
          {where}
        </span>
      </Link>
      <span className="flex w-20 shrink-0 justify-end">
        {owns && update && (
          <Button
            size="sm"
            onClick={() => consent({ offer: offer!, installed: extension })}
          >
            Update
          </Button>
        )}
        {extension.dev && (
          <Link
            to="/extensions/yours"
            className="text-[13px] text-faint hover:text-foreground"
          >
            Made here
          </Link>
        )}
      </span>
      <Switch
        aria-label={extension.name}
        checked={extension.enabled}
        disabled={!owns || busy}
        onCheckedChange={(on) =>
          act(() =>
            on ? enableExtension(extension.id) : disableExtension(extension.id),
          )
        }
      />
    </WithMenu>
  );
}

function Group({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode[];
}) {
  if (!children.length) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="px-3 text-[13px] text-faint">{title}</h2>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

/** What the workspace has, what agents propose and what more there is, found with one search. */
export function ExtensionsHome({
  extensions,
  marketplace,
  error,
  proposerOf,
  owns,
  busy,
  act,
  consent,
}: {
  extensions: Extension[] | undefined;
  marketplace?: Marketplace;
  error: string;
  proposerOf: (extension: Extension) => string;
  owns: boolean;
  busy: boolean;
  act: Act;
  consent: (consent: Consent) => void;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const offers = marketplace?.offers ?? [];
  const typed = query.trim().toLowerCase();
  const found = (extensions ?? []).filter(
    (e) =>
      !typed ||
      [e.name, e.description, e.publisher, e.id].some((text) =>
        text.toLowerCase().includes(typed),
      ),
  );
  const groups = extensionGroups(found, offers);
  const all = extensionGroups(extensions ?? [], offers);
  const settled = (extensions?.length ?? 0) - all.proposals.length;
  const row = (extension: Extension) => (
    <Row
      key={extension.id}
      extension={extension}
      offer={offerFor(extension, offers)}
      owns={owns}
      busy={busy}
      act={act}
      consent={consent}
    />
  );
  return (
    <div className="@container -mx-3 flex flex-col gap-7">
      <header className="flex items-center gap-2 px-3">
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-3 text-faint ring-1 ring-border focus-within:ring-input">
          <SearchIcon className="size-4 shrink-0" />
          <input
            aria-label="Find an extension"
            placeholder="Find an extension"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-faint"
          />
        </label>
      </header>
      {error && <p className="px-3 text-sm text-destructive">{error}</p>}
      {all.proposals.length > 0 && !typed && (
        <section aria-label="Proposed" className="flex flex-col gap-2 px-3">
          <h2 className="text-[13px] text-attention">
            Proposed by your agents
          </h2>
          <Proposals
            proposals={all.proposals}
            proposerOf={proposerOf}
            owns={owns}
            busy={busy}
            act={act}
            consent={consent}
          />
        </section>
      )}
      {all.updates.length > 1 && owns && !typed && (
        <p className="flex items-center gap-3 px-3 text-[14px]">
          {all.updates.length} updates
          <Button
            size="sm"
            onClick={() =>
              consent({
                updates: all.updates.map(({ offer, extension }) => ({
                  offer,
                  installed: extension,
                })),
              })
            }
          >
            Update all
          </Button>
        </p>
      )}
      <Group title="In this workspace">
        {[...groups.active, ...groups.development, ...groups.disabled].map(row)}
      </Group>
      {typed && !found.length && (
        <p className="px-3 text-[14px] text-muted-foreground">
          No extension by that name.
        </p>
      )}
      {extensions && !settled && !typed && (
        <p className="px-3 text-[14px] text-muted-foreground">No extensions.</p>
      )}
    </div>
  );
}

/** What agents proposed, waiting for the owner: nothing runs before they enable it. */
function Proposals({
  proposals,
  proposerOf,
  owns,
  busy,
  act,
  consent,
}: {
  proposals: Extension[];
  proposerOf: (extension: Extension) => string;
  owns: boolean;
  busy: boolean;
  act: Act;
  consent: (consent: Consent) => void;
}) {
  if (!proposals.length)
    return <p className="text-sm text-muted-foreground">No proposals.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {proposals.map((proposal) => {
        const agent = proposerOf(proposal);
        return (
          <li
            key={proposal.id}
            aria-label={proposal.name}
            className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-4 rounded-xl border bg-card p-4.5 max-md:grid-cols-[auto_minmax(0,1fr)]"
          >
            <ExtensionIcon id={proposal.id} extension={proposal} />
            <div className="flex min-w-0 flex-col gap-2">
              <p className="flex flex-wrap items-baseline gap-2.5">
                <Link
                  to={`/extensions/${encodeURIComponent(proposal.id)}`}
                  className="font-semibold hover:underline"
                >
                  {proposal.name}
                </Link>
                <span className="font-mono text-xs text-faint">
                  {proposal.version}
                </span>
                <span className="text-[12.5px] text-agent">
                  Proposed by {agent}
                </span>
              </p>
              {proposal.description && (
                <p className="text-[13px] text-muted-foreground">
                  {proposal.description}
                </p>
              )}
              <p className="flex flex-wrap gap-1.5">
                {proposal.parts.map((part) => (
                  <span
                    key={part}
                    className="rounded-full border px-2 text-[11.5px] text-muted-foreground"
                  >
                    {partNames[part] ?? part}
                  </span>
                ))}
              </p>
            </div>
            {owns && (
              <div className="flex flex-col items-stretch gap-2 max-md:col-span-2 max-md:flex-row">
                <Button size="sm" onClick={() => consent({ proposal, agent })}>
                  Review and enable
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => act(() => removeExtension(proposal.id))}
                >
                  Remove
                </Button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Opened(props: Omit<Parameters<typeof ExtensionPage>[0], "id">) {
  const { id = "" } = useParams();
  return <ExtensionPage id={id} {...props} />;
}

/**
 * The workspace's extensions: Installed and Proposals, the Marketplace a page of its own, each
 * extension a page; installing, updating and enabling ask first, in one dialog.
 */
export function ExtensionsPage({
  chat,
  sessions,
  owns,
  busy,
  perform,
}: {
  chat: Chat;
  /** The workspace's sessions, which may have proposed an extension. */
  sessions: ChatSession[];
  owns: boolean;
  busy: boolean;
  perform: Perform;
}) {
  const actors = useContext(UiActors);
  const { me } = useMe(actors);
  const { extensions, error, reload } = useExtensions();
  const {
    marketplace,
    error: marketplaceError,
    reload: reloadMarketplace,
  } = useMarketplace();
  const [consent, setConsent] = useState<Consent>();
  const reloadAll = () => {
    void reload();
    void reloadMarketplace();
  };
  // The lists are read again after each change made here, done or refused, besides the
  // kernel's notices of changes made anywhere.
  const performed: Perform = (operation) =>
    perform(operation).finally(reloadAll);
  const act: Act = (operation) =>
    void performed(async () => {
      await operation();
    });
  const home = (
    <ExtensionsHome
      extensions={extensions}
      marketplace={marketplace}
      error={error}
      proposerOf={(extension) => proposer(extension, actors, sessions)}
      owns={owns}
      busy={busy}
      act={act}
      consent={setConsent}
    />
  );
  return (
    <Shelf extensions={extensions} marketplace={marketplace} owns={owns}>
      <Routes>
        <Route index element={home} />
        <Route path="proposals" element={home} />
        <Route
          path="marketplace"
          element={
            <Offers
              extensions={extensions}
              marketplace={marketplace}
              error={marketplaceError}
              owns={owns}
              consent={setConsent}
            />
          }
        />
        <Route
          path="yours"
          element={
            <MadeHere
              extensions={extensions}
              marketplace={marketplace}
              owns={owns}
              busy={busy}
              perform={performed}
            />
          }
        />
        <Route
          path="new"
          element={
            <MakeExtension
              chat={chat}
              actors={actors}
              me={me}
              perform={performed}
              busy={busy}
            />
          }
        />
        <Route
          path=":id"
          element={
            <Opened
              extensions={extensions}
              marketplace={marketplace}
              owns={owns}
              busy={busy}
              perform={performed}
              consent={setConsent}
            />
          }
        />
      </Routes>
      {consent &&
        ("updates" in consent ? (
          <UpdatesDialog
            updates={consent.updates}
            close={() => setConsent(undefined)}
            done={reloadAll}
          />
        ) : (
          <ConsentDialog
            consent={consent}
            marketplace={marketplace}
            close={() => setConsent(undefined)}
            done={reloadAll}
          />
        ))}
    </Shelf>
  );
}
