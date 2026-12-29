import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  Link,
  NavLink,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router";
import {
  CheckIcon,
  EllipsisIcon,
  FolderOpenIcon,
  LaptopIcon,
  LibraryIcon,
  PackagePlusIcon,
  PlusIcon,
  RotateCwIcon,
  SearchIcon,
  Share2Icon,
  Trash2Icon,
} from "lucide-react";
import { cn } from "cn";
import {
  addMarketplace,
  errorMessage,
  extensionCategories,
  harnessLabels,
  kernelUrl,
  loadExtensionFolder,
  marketplaceIndexes,
  marketplaceName,
  offerAction,
  removeMarketplace,
  extensionsNotice,
  useMarketplaces,
  createExtension,
  extensionShares,
  folderIn,
  haveExtensionMade,
  newExtensionId,
  shareExtension,
  useExtensionsFolder,
} from "@zerolux/chat";
import type {
  Actor,
  Chat,
  Extension,
  Harness,
  Marketplace,
  MarketplaceOffer,
  Perform,
  SharePlace,
  NewExtension,
} from "@zerolux/chat";
import { ExtensionIcon } from "./extension-bits";
import type { Consent } from "./extension-bits";
import { FolderInput } from "./folder-input";
import { Coming } from "@/components/coming";
import { WorkspaceMark } from "./instance";
import { lucideIcon } from "./lucide-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";

const entry =
  "flex h-8.5 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:bg-foreground/8 aria-[current=page]:text-foreground data-on:bg-foreground/8 data-on:text-foreground [&>svg]:size-4 [&>svg]:shrink-0";
const Count = ({ children, asks }: { children: number; asks?: boolean }) =>
  children > 0 && (
    <span
      className={cn(
        "ml-auto text-[12.5px] text-faint tabular-nums",
        asks && "font-semibold text-attention",
      )}
    >
      {children}
    </span>
  );

/** A marketplace's own mark: its first letter, or this computer. */
function MarketMark({
  index,
  name,
  className,
}: {
  index: string;
  name: string;
  className?: string;
}) {
  return index.startsWith("file:") ? (
    <span
      aria-hidden
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground [&>svg]:size-[62%]",
        className,
      )}
    >
      <LaptopIcon />
    </span>
  ) : (
    <WorkspaceMark
      name={name}
      className={cn("size-5 rounded-md text-[10.5px]", className)}
    />
  );
}

/**
 * The extensions' own page: at its side what the workspace has, what is made here and each
 * marketplace it can take from; beside it, one of them.
 */
export function Shelf({
  extensions,
  marketplace,
  owns,
  children,
}: {
  extensions: Extension[] | undefined;
  marketplace?: Marketplace;
  owns: boolean;
  children: ReactNode;
}) {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const from = params.get("from");
  const settled = (extensions ?? []).filter((one) => !one.proposed_by);
  const waits = (extensions ?? []).filter((one) => one.proposed_by).length;
  const mine = settled.filter((one) => one.dev).length;
  const indexes = marketplaceIndexes(marketplace);
  const [adding, setAdding] = useState(false);
  const at = (index?: string) =>
    pathname.endsWith("/marketplace") && from === (index ?? null);
  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col">
      <nav
        aria-label="Extensions"
        className="flex w-60 shrink-0 flex-col gap-0.5 overflow-y-auto border-r px-2.5 pt-4 pb-6 max-md:no-scrollbar max-md:w-full max-md:flex-row max-md:gap-1 max-md:overflow-x-auto max-md:border-r-0 max-md:border-b max-md:px-4 max-md:py-2.5"
      >
        <NavLink to="/extensions" end className={entry}>
          <CheckIcon />
          In this workspace
          <Count asks={waits > 0}>{waits || settled.length - mine}</Count>
        </NavLink>
        <NavLink to="/extensions/yours" className={entry}>
          <PackagePlusIcon />
          Made here
          <Count>{mine}</Count>
        </NavLink>
        <h2 className="mt-5 px-2.5 pb-1.5 text-[13px] text-faint max-md:hidden">
          Marketplaces
        </h2>
        <Link
          to="/extensions/marketplace"
          data-on={at() || undefined}
          className={entry}
        >
          <LibraryIcon />
          All of them
          <Count>{marketplace?.offers.length ?? 0}</Count>
        </Link>
        {indexes.map((index) => {
          const name = marketplaceName(index, marketplace);
          const failed = marketplace?.errors.some((one) => one.index === index);
          return (
            <Link
              key={index}
              to={`/extensions/marketplace?from=${encodeURIComponent(index)}`}
              title={index}
              data-on={at(index) || undefined}
              className={cn(entry, "pl-2")}
            >
              <MarketMark index={index} name={name} />
              <span className="truncate">{name}</span>
              {failed ? (
                <span className="ml-auto text-[12px] text-destructive">
                  Not read
                </span>
              ) : (
                <Count>
                  {
                    (marketplace?.offers ?? []).filter(
                      (offer) => offer.index === index,
                    ).length
                  }
                </Count>
              )}
            </Link>
          );
        })}
        {owns && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className={cn(entry, "text-faint")}
          >
            <PlusIcon />
            Add a marketplace
          </button>
        )}
      </nav>
      <div className="@container min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-6 pt-5 pb-16 max-md:px-4">
          {children}
        </div>
      </div>
      {adding && <AddMarketplace close={() => setAdding(false)} />}
    </div>
  );
}

function AddMarketplace({ close }: { close: () => void }) {
  const navigate = useNavigate();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a marketplace</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setBusy(true);
            setError("");
            addMarketplace(kernelUrl(), url)
              .then(
                (added) => {
                  close();
                  void navigate(
                    `/extensions/marketplace?from=${encodeURIComponent(added.url)}`,
                  );
                },
                (problem: unknown) => setError(errorMessage(problem)),
              )
              .finally(() => setBusy(false));
          }}
        >
          <label className="flex flex-col gap-2 text-[13.5px]">
            Its address
            <Input
              autoFocus
              type="url"
              required
              aria-label="Marketplace address"
              placeholder="https://extensions.example.com/index.json"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="h-10"
            />
          </label>
          {error && (
            <p role="alert" className="text-[13px] text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !url.trim()}>
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Card({
  offer,
  installed,
  marketplace,
  owns,
  named,
  consent,
}: {
  offer: MarketplaceOffer;
  installed?: Extension;
  marketplace?: Marketplace;
  owns: boolean;
  /** Which marketplace it is in, where several are shown. */
  named: boolean;
  consent: (consent: Consent) => void;
}) {
  const action = offerAction(offer);
  const from = marketplaceName(offer.index, marketplace);
  return (
    <li className="group/card relative flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-border transition-shadow hover:ring-input">
      <span className="flex items-start gap-3">
        <ExtensionIcon id={offer.id} extension={installed} card={offer.card} />
        <span className="flex min-w-0 flex-1 flex-col">
          <Link
            to={`/extensions/${encodeURIComponent(offer.id)}`}
            className="truncate text-[14.5px] font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2"
          >
            {offer.name}
          </Link>
          <span className="flex items-center gap-1.5 truncate text-[12.5px] text-faint">
            {named && (
              <MarketMark
                index={offer.index}
                name={from}
                className="size-3.5 rounded-[4px] text-[8px]"
              />
            )}
            <span className="truncate">{named ? from : offer.publisher}</span>
          </span>
        </span>
        {owns && action !== "installed" ? (
          <Button
            size="sm"
            variant={action === "update" ? "default" : "outline"}
            onClick={() => consent({ offer, installed })}
            className="relative z-1"
          >
            {action === "update" ? "Update" : "Install"}
          </Button>
        ) : (
          action === "installed" && (
            <span className="flex h-7 items-center gap-1 text-[12.5px] text-faint">
              <CheckIcon className="size-3.5" />
              Here
            </span>
          )
        )}
      </span>
      <span className="line-clamp-2 min-h-10 text-[13.5px] leading-5 text-muted-foreground">
        {offer.description}
      </span>
    </li>
  );
}

/** What one marketplace offers, or all of them: searched together, and by what it is for. */
export function Offers({
  extensions,
  marketplace,
  error,
  owns,
  consent,
}: {
  extensions: Extension[] | undefined;
  marketplace?: Marketplace;
  error: string;
  owns: boolean;
  consent: (consent: Consent) => void;
}) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const from = params.get("from");
  const category = params.get("for");
  const [query, setQuery] = useState("");
  const { marketplaces } = useMarketplaces();
  const typed = query.trim().toLowerCase();
  const here = (marketplace?.offers ?? []).filter(
    (offer) => !from || offer.index === from,
  );
  const used = extensionCategories.filter((one) =>
    here.some((offer) => offer.card?.categories.includes(one.id)),
  );
  const offers = here.filter(
    (offer) =>
      (!category || offer.card?.categories.includes(category)) &&
      (!typed ||
        [
          offer.id,
          offer.name,
          offer.description,
          offer.publisher,
          ...(offer.card?.keywords ?? []),
        ].some((text) => text.toLowerCase().includes(typed))),
  );
  // What one can still get comes before what one has.
  const order = { update: 0, install: 1, installed: 2 };
  offers.sort((a, b) => order[offerAction(a)] - order[offerAction(b)]);
  const name = from ? marketplaceName(from, marketplace) : "";
  const failed = marketplace?.errors.find((one) => one.index === from);
  const own = marketplaces?.find((one) => one.url === from);
  const choose = (id: string | null) =>
    setParams(
      { ...(from && { from }), ...(id && { for: id }) },
      { replace: true },
    );
  const chip =
    "h-7.5 shrink-0 rounded-lg px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-pressed:bg-foreground aria-pressed:text-background";
  return (
    <div className="flex flex-col gap-5">
      {from && (
        <header className="flex items-center gap-3.5">
          <MarketMark
            index={from}
            name={name}
            className="size-11 rounded-xl text-[19px]"
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <h1 className="truncate text-[17px] font-semibold">{name}</h1>
            <span className="truncate text-[13px] text-faint">
              {own?.computer ? "Extensions kept on this computer" : from}
            </span>
          </span>
          {owns && own && !own.computer && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="ghost" size="icon-sm" aria-label="More" />
                }
              >
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem
                  onClick={() => void navigator.clipboard?.writeText(from)}
                >
                  <LibraryIcon />
                  Copy its address
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() =>
                    void removeMarketplace(kernelUrl(), from).then(() =>
                      navigate("/extensions/marketplace"),
                    )
                  }
                >
                  <Trash2Icon />
                  Take it off the list
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </header>
      )}
      <label className="flex h-10 items-center gap-2.5 rounded-lg px-3 text-faint ring-1 ring-border focus-within:ring-input">
        <SearchIcon className="size-4 shrink-0" />
        <input
          aria-label="Find an extension"
          placeholder={from ? `Find in ${name}` : "Find in every marketplace"}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-faint"
        />
      </label>
      {used.length > 1 && (
        <div
          role="group"
          aria-label="What it is for"
          className="-mx-1 flex flex-wrap gap-1"
        >
          <button
            type="button"
            aria-pressed={!category}
            onClick={() => choose(null)}
            className={chip}
          >
            Everything
          </button>
          {used.map((one) => (
            <button
              key={one.id}
              type="button"
              aria-pressed={category === one.id}
              onClick={() => choose(category === one.id ? null : one.id)}
              className={chip}
            >
              {one.name}
            </button>
          ))}
        </div>
      )}
      {(error || failed) && (
        <p role="alert" className="text-[13.5px] text-destructive">
          {error || failed?.error}
        </p>
      )}
      {!marketplace && !error && <Coming />}
      <ul className="grid gap-3.5 @xl:grid-cols-2 @4xl:grid-cols-3">
        {offers.map((offer) => (
          <Card
            key={offer.index + offer.id}
            offer={offer}
            installed={extensions?.find((one) => one.id === offer.id)}
            marketplace={marketplace}
            owns={owns}
            named={!from}
            consent={consent}
          />
        ))}
      </ul>
      {marketplace && !offers.length && !failed && (
        <p className="text-[14px] text-muted-foreground">
          {typed || category
            ? "Nothing like that here."
            : "It has nothing yet."}
        </p>
      )}
    </div>
  );
}

const brings = [
  {
    id: "page",
    title: "A page",
    about: "With its icon in the bar",
    icon: "panel-left",
  },
  {
    id: "home",
    title: "A widget",
    about: "For anyone's home",
    icon: "layout-grid",
  },
  {
    id: "session",
    title: "A panel",
    about: "Beside sessions",
    icon: "panel-right",
  },
  {
    id: "message",
    title: "An action",
    about: "On messages",
    icon: "message-square-plus",
  },
  { id: "tools", title: "Tools", about: "Your agents can use", icon: "wrench" },
] as const;

/** Making one: told to an agent, from a first draft written for one, or from a folder one has. */
export function MakeExtension({
  chat,
  actors,
  me,
  perform,
  busy,
}: {
  chat: Chat;
  actors: Actor[];
  me?: Actor;
  perform: Perform;
  busy: boolean;
}) {
  const navigate = useNavigate();
  const [way, setWay] = useState<"agent" | "start" | "folder">("agent");
  const [words, setWords] = useState("");
  const [who, setWho] = useState("claude-code");
  const [name, setName] = useState("");
  const [parts, setParts] = useState<string[]>(["page"]);
  const [language, setLanguage] =
    useState<NewExtension["language"]>("typescript");
  const [folder, setFolder] = useState("");
  const agents = actors.filter(
    (a) => a.kind === "agent" && a.owner_id === me?.id,
  );
  const id = newExtensionId(me?.name, name);
  const own = useExtensionsFolder();
  // Its own folder, in the one chosen or among the person's extensions.
  const inside = folder || own;
  const ways = [
    {
      id: "agent",
      title: "Tell an agent",
      about: "Say what it should do; it writes it and proposes it to you",
      icon: "bot",
    },
    {
      id: "start",
      title: "Write it yourself",
      about: "A folder with a first draft that already runs",
      icon: "file-code",
    },
    {
      id: "folder",
      title: "Open a folder",
      about: "One you or someone else began",
      icon: "folder-open",
    },
  ] as const;
  const ask = () =>
    void perform(async () => {
      const session = await haveExtensionMade(
        chat,
        words.trim(),
        agents.find((a) => a.id === who) ?? (who as Harness),
      );
      void navigate(`/console/${session.id}`);
    });
  const start = () =>
    void perform(async () => {
      await createExtension({
        id,
        name: name.trim(),
        language,
        brings: parts,
        ...(folder && { folder: folderIn(folder, id.split(".")[1]!) }),
      });
      void navigate("/extensions/yours");
    });
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <h1 className="text-[17px] font-semibold">New extension</h1>
      <div
        role="radiogroup"
        aria-label="How"
        className="grid gap-3 @xl:grid-cols-3"
      >
        {ways.map((one) => {
          const Icon = lucideIcon(one.icon);
          return (
            <button
              key={one.id}
              type="button"
              role="radio"
              aria-checked={way === one.id}
              onClick={() => setWay(one.id)}
              className="flex flex-col gap-2.5 rounded-xl bg-card p-4 text-left ring-1 ring-border transition-shadow hover:ring-input aria-checked:ring-2 aria-checked:ring-foreground"
            >
              <Icon className="size-5 text-muted-foreground" />
              <span className="flex flex-col gap-0.5">
                <span className="text-[14.5px] font-medium">{one.title}</span>
                <span className="text-[13px] leading-4.5 text-faint">
                  {one.about}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {way === "agent" && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            ask();
          }}
        >
          <textarea
            autoFocus
            aria-label="What it should do"
            placeholder="A page with the customers, taken from our Stripe, and who wrote to us last"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            rows={4}
            className="resize-none rounded-xl bg-card px-4 py-3 text-[14.5px] leading-6 ring-1 ring-input outline-none placeholder:text-faint focus:ring-faint"
          />
          <span className="flex items-center gap-2">
            <NativeSelect
              aria-label="Who makes it"
              value={who}
              onChange={(e) => setWho(e.target.value)}
            >
              {(Object.keys(harnessLabels) as Harness[]).map((one) => (
                <NativeSelectOption key={one} value={one}>
                  {harnessLabels[one]}
                </NativeSelectOption>
              ))}
              {agents.map((a) => (
                <NativeSelectOption key={a.id} value={a.id}>
                  {a.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Button
              type="submit"
              disabled={busy || !words.trim()}
              className="ml-auto"
            >
              Make it
            </Button>
          </span>
        </form>
      )}
      {way === "start" && (
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <label className="flex flex-col gap-2 text-[13.5px]">
            Name
            <Input
              autoFocus
              aria-label="Name"
              placeholder="Customers"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-10 text-[14.5px]"
            />
            <span className="text-[12.5px] text-faint">{id}</span>
          </label>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-[13.5px]">What it brings</legend>
            <div className="grid gap-2 @xl:grid-cols-2">
              {brings.map((one) => {
                const Icon = lucideIcon(one.icon);
                const on = parts.includes(one.id);
                return (
                  <button
                    key={one.id}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() =>
                      setParts(
                        on
                          ? parts.filter((part) => part !== one.id)
                          : [...parts, one.id],
                      )
                    }
                    className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-left ring-1 ring-border hover:bg-accent aria-checked:ring-foreground"
                  >
                    <Icon className="size-4.5 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[14px]">{one.title}</span>
                      <span className="text-[12.5px] text-faint">
                        {one.about}
                      </span>
                    </span>
                    {on && <CheckIcon className="size-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="grid gap-4 @xl:grid-cols-[10rem_1fr]">
            <label className="flex flex-col gap-2 text-[13.5px]">
              Written in
              <NativeSelect
                aria-label="Language"
                value={language}
                onChange={(e) =>
                  setLanguage(e.target.value as NewExtension["language"])
                }
                className="h-9 w-full"
              >
                <NativeSelectOption value="typescript">
                  TypeScript
                </NativeSelectOption>
                <NativeSelectOption value="python">Python</NativeSelectOption>
              </NativeSelect>
            </label>
            <div className="flex flex-col gap-2 text-[13.5px]">
              Folder
              <FolderInput value={inside ?? null} onChange={setFolder} />
            </div>
          </div>
          <Button
            type="submit"
            disabled={busy || !name.trim() || !parts.length}
            className="self-end"
          >
            Create it
          </Button>
        </form>
      )}
      {way === "folder" && (
        <form
          className="flex items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void perform(async () => {
              await loadExtensionFolder(folder);
              extensionsNotice();
              void navigate("/extensions/yours");
            });
          }}
        >
          <span className="min-w-0 flex-1">
            <FolderInput value={folder || null} onChange={setFolder} />
          </span>
          <Button type="submit" disabled={busy || !folder} className="h-9">
            <FolderOpenIcon />
            Open it
          </Button>
        </form>
      )}
    </div>
  );
}

/** What is made here: each with its folder, read again as it changes, and given to others. */
export function MadeHere({
  extensions,
  marketplace,
  owns,
  busy,
  perform,
}: {
  extensions: Extension[] | undefined;
  marketplace?: Marketplace;
  owns: boolean;
  busy: boolean;
  perform: Perform;
}) {
  const mine = (extensions ?? []).filter((one) => one.dev);
  const [sharing, setSharing] = useState<Extension>();
  const [read, setRead] = useState<string>();
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-center gap-3">
        <h1 className="flex-1 text-[17px] font-semibold">Made here</h1>
        {owns && (
          <Link
            to="/extensions/new"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-foreground px-3 text-[13px] font-medium text-background hover:bg-foreground/85 [&>svg]:size-4"
          >
            <PlusIcon />
            New extension
          </Link>
        )}
      </header>
      {mine.length ? (
        <ul className="flex flex-col gap-2">
          {mine.map((one) => {
            const shared = (marketplace?.offers ?? []).filter(
              (offer) => offer.id === one.id,
            );
            return (
              <li
                key={one.id}
                className="flex items-center gap-3.5 rounded-xl bg-card p-4 ring-1 ring-border"
              >
                <ExtensionIcon id={one.id} extension={one} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <Link
                    to={`/extensions/${encodeURIComponent(one.id)}`}
                    className="truncate text-[14.5px] font-medium hover:underline"
                  >
                    {one.name}
                    <span className="ml-2 font-normal text-faint tabular-nums">
                      {one.version}
                    </span>
                  </Link>
                  <span
                    className={cn(
                      "truncate text-[13px] text-faint",
                      one.error && "text-destructive",
                    )}
                  >
                    {one.error ?? one.source}
                  </span>
                </span>
                {shared.length > 0 && (
                  <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground max-lg:hidden">
                    In{" "}
                    {shared
                      .map((offer) => marketplaceName(offer.index, marketplace))
                      .join(", ")}
                  </span>
                )}
                {owns && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Read ${one.name} again`}
                      title="Read it again"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          await loadExtensionFolder(one.source);
                          setRead(one.id);
                          setTimeout(() => setRead(undefined), 2500);
                        })
                      }
                    >
                      {read === one.id ? <CheckIcon /> : <RotateCwIcon />}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSharing(one)}
                    >
                      <Share2Icon />
                      Share
                    </Button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        extensions && (
          <Link
            to="/extensions/new"
            className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-input px-6 py-12 text-center hover:bg-accent"
          >
            <PackagePlusIcon className="mb-1 size-6 text-muted-foreground" />
            <span className="text-[15px] font-medium">Make your own</span>
            <span className="max-w-sm text-[13.5px] text-muted-foreground">
              A page, a widget, a tool for your agents: say what you need, or
              write it yourself
            </span>
          </Link>
        )
      )}
      {sharing && (
        <Share
          extension={sharing}
          marketplace={marketplace}
          close={() => setSharing(undefined)}
        />
      )}
    </div>
  );
}

/** Giving one to others: the marketplace it goes in, as the version it is now. */
function Share({
  extension,
  marketplace,
  close,
}: {
  extension: Extension;
  marketplace?: Marketplace;
  close: () => void;
}) {
  const [places, setPlaces] = useState<SharePlace[]>([]);
  const [to, setTo] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const failed = (problem: unknown) => setError(errorMessage(problem));
  useEffect(() => void extensionShares().then(setPlaces, failed), []);
  const chosen = to ?? places[0]?.index;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Share {extension.name} {extension.version}
          </DialogTitle>
        </DialogHeader>
        <div
          role="radiogroup"
          aria-label="Where"
          className="flex flex-col gap-2"
        >
          {places.map((one) => {
            const name = one.computer
              ? "This computer"
              : marketplaceName(one.index, marketplace);
            return (
              <button
                key={one.index}
                type="button"
                role="radio"
                aria-checked={chosen === one.index}
                onClick={() => setTo(one.index)}
                className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-left ring-1 ring-border hover:bg-accent aria-checked:ring-foreground"
              >
                <MarketMark index={one.index} name={name} className="size-8" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[14px]">{name}</span>
                  <span className="truncate text-[12.5px] text-faint">
                    {one.computer
                      ? "Every workspace of this computer"
                      : "Everyone who has this marketplace"}
                  </span>
                </span>
                {chosen === one.index && <CheckIcon className="size-4" />}
              </button>
            );
          })}
        </div>
        {error && (
          <p role="alert" className="text-[13.5px] text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={busy || !chosen}
            onClick={() => {
              setBusy(true);
              setError("");
              void shareExtension(extension.id, chosen!)
                .then(close, failed)
                .finally(() => setBusy(false));
            }}
          >
            Share
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
