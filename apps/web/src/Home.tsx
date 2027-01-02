import { useEffect, useRef, useState } from "react";
import { TalkStart } from "./talk";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  CheckIcon,
  ChevronDownIcon,
  FolderIcon,
  FolderOpenIcon,
  GitBranchIcon,
  ImagePlusIcon,
  MonitorIcon,
  MessageSquarePlusIcon,
  PhoneIcon,
  PlusIcon,
  UsersIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  useTalks,
  accountReady,
  agentSettingFields,
  claudeModes,
  codexApprovalPolicies,
  codexSandboxes,
  directChat,
  draftOf,
  folderName,
  harnessLabels,
  inputImageTypes,
  joinedHarnesses,
  ownComputers,
  recentFolders,
  saveDraft,
  startsHere,
  useFollowedDraft,
  useHostAccounts,
  useSessionCatalog,
  useVoice,
} from "@zerolux/chat";
import type { Chat, Harness, Host, NewSession, Perform } from "@zerolux/chat";
import type { Actor } from "./api";
import { sendsOnEnter } from "./ChatView";
import { imageOf } from "./Console";
import { draftFiles, heldRecordings } from "./draft-files";
import { useFolderChoice } from "./folder-input";
import { useSpokenSessions } from "./session-output";
import { last } from "./new-work";
import { useTypeInto } from "./type-into";
import { Composer } from "@/components/composer";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { CatalogStatus, ModelSelect } from "@/components/model-select";
import { useSessionImages } from "@/components/session-images";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";

const harnesses: Harness[] = ["claude-code", "codex", "pi"];
const BOX = "new-work";
const chip =
  "flex h-7 max-w-52 min-w-0 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-accent [&>svg]:size-3.5 [&>svg]:shrink-0";

/** A choice in sight, one of a few. */
export const tile =
  "flex min-w-0 items-center gap-2.5 rounded-xl text-[14px] ring-1 ring-border transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground/7 aria-pressed:ring-foreground/45";

/**
 * What to do, for whom and where: writing it starts it. A harness starts a session of its own
 * in the folder. An agent goes on in its main one unless given a branch, host or model override.
 */
export function NewWork({
  chat,
  actors,
  hosts,
  owner,
  owns,
  busy,
  perform,
  autoFocus,
  find,
  up,
  sent,
  page,
}: {
  /** It stands at the foot: what it offers opens over it. */
  up?: boolean;
  /** A page of its own, for a new session: with whom and where are in sight under it. */
  page?: boolean;
  chat: Chat;
  actors: Actor[];
  hosts?: Host[];
  owner: Actor;
  owns: boolean;
  busy: boolean;
  perform: Perform;
  autoFocus?: boolean;
  /** What one already has by the words written: it opens instead of starting. */
  find?: (words: string) => {
    key: string;
    to: string;
    mark: ReactNode;
    title: string;
    about: string;
  }[];
  /** Told once the work has begun, as to close what it was written in. */
  sent?: () => void;
}) {
  const navigate = useNavigate();
  const kept = last.use();
  const agents = actors.filter(
    (a) => a.kind === "agent" && a.owner_id === owner.id,
  );
  const agent = agents.find((a) => a.id === kept.with);
  // Someone one talks with, a person or a group: the words go to their chat.
  const people = actors.filter((a) => a.kind === "human" && a.id !== owner.id);
  const groups = chat.conversations.filter((c) => c.kind === "group");
  const group = page
    ? undefined
    : groups.find((c) => `chat:${c.id}` === kept.with);
  const person = page ? undefined : people.find((a) => a.id === kept.with);
  const talk = !!group || !!person;
  const harness: Harness =
    agent?.harness ?? (harnesses.find((h) => h === kept.with) || "claude-code");
  const computers = ownComputers(hosts, owner.id);
  const here = startsHere(hosts, owner.id, owns);
  const [chosen, setWhere] = useState<string>();
  // The computer chosen, as long as it is one of theirs, connected or not; else the first
  // there is: the computers may be read after this opens, and change while it is open.
  const theirs = hosts?.find(
    (h) => h.id === chosen && !h.here && h.joined && h.person_id === owner.id,
  );
  const places =
    theirs && !computers.includes(theirs) ? [...computers, theirs] : computers;
  const where = theirs?.id ?? (here ? "" : (places[0]?.id ?? ""));
  // A folder is of one computer: the one the work goes to offers its own, never another's.
  const on = (host?: string | null) =>
    hosts?.find((one) => one.id === host && !one.here)?.id ?? "";
  const there = where || undefined;
  // The folder worked in last comes first, as sessions write.
  const folders = recentFolders(
    useSpokenSessions(chat.sessions).filter((one) => on(one.host_id) === where),
  );
  const keptFolder = on(kept.host) === where ? kept.folder : "";
  const folder = keptFolder || agent?.folder || folders[0] || "";
  const {
    choose,
    sheet,
    error: folderError,
  } = useFolderChoice(folder, (path) =>
    last.set({ ...last.current(), folder: path, host: there }),
  );
  const [text, setText] = useState(() => draftOf(BOX));
  useFollowedDraft(BOX, setText);
  const write = (next: string) => {
    // Once something is written its folder stays: another session at work does not move it.
    if (next && !agent && !keptFolder && folder)
      last.set({ ...last.current(), folder, host: there });
    setText(next);
    saveDraft(BOX, next);
  };
  const [files] = useState(() => draftFiles(BOX));
  const attachments = useSessionImages(!busy, files);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useTypeInto(box, BOX, true);
  useEffect(() => {
    if (!autoFocus) return;
    // Once what it opens in has placed it: a dialog takes the focus as it comes.
    // The box looks for words still to be written down as it opens, and is drawn again after.
    const timers = [40, 140, 320, 700].map((after, i) =>
      setTimeout(() => {
        const field = box.current;
        if (!field) return;
        const active = document.activeElement;
        const dialog = field.closest('[role="dialog"]');
        if (
          active === document.body ||
          (!i && dialog && (dialog === active || !dialog.contains(active)))
        )
          field.focus({ preventScroll: true });
      }, after),
    );
    return () => timers.forEach(clearTimeout);
  }, [autoFocus]);
  const voice = useVoice();
  // How it starts besides: each harness's own choices, left to it until one is made.
  const [branch, setBranch] = useState("");
  const [set, setSet] = useState<Record<string, string>>({});
  const choice = (key: string) => set[key] ?? "";
  const catalog = useSessionCatalog(
    harness,
    undefined,
    where || undefined,
    folder,
  );
  const models = catalog.data?.models ?? [];
  const [model, efforts] = agentSettingFields(
    harness,
    models,
    choice("model") || agent?.model,
  );
  const guestOn = hosts?.find(
    (h) => h.here && h.open && h.person_id !== owner.id,
  )?.id;
  const { accounts } = useHostAccounts(guestOn);
  const ready =
    talk || !guestOn || where !== "" || accountReady(accounts, harness);
  const pickWith = (id: string) => {
    // An agent's own folder comes with it; without one, the folder chosen stays.
    const own = agents.find((a) => a.id === id)?.folder;
    last.set(own ? { with: id, folder: own } : { ...last.current(), with: id });
    setSet({});
  };
  const talks = useTalks();
  /** With `aloud`, one talks with the session as it starts: what is written goes first. */
  const send = async (aloud?: boolean) => {
    const words = text.trim();
    const empty = !words && !attachments.picked.length;
    if ((empty && !aloud) || busy || !ready) return;
    const picked = attachments.picked;
    let to = "";
    const started = await perform(async () => {
      if (talk) {
        const to_ =
          group ??
          directChat(chat.conversations, owner.id, person!.id) ??
          (await chat.create("dm", person!.name, [{ actor_id: person!.id }]));
        void chat.send(to_, { id: crypto.randomUUID(), text: words });
        to = `/chats/${to_.id}`;
        return;
      }
      const images = await Promise.all(picked.map(({ file }) => imageOf(file)));
      // Nothing is asked of it yet: its agent's main session is the one to talk with.
      const main = empty && !page && agent?.main_session_id;
      if (main) {
        to = `/console/${main}`;
        talks?.start(main);
        return;
      }
      // The agent's main session keeps its model. Explicit overrides start a new one.
      if (
        !empty &&
        agent &&
        !page &&
        !branch &&
        !where &&
        !choice("model") &&
        !choice("effort")
      ) {
        const { session } = await chat.inputAgent(agent.id, words, {
          images,
          folder:
            keptFolder && keptFolder !== agent.folder ? keptFolder : undefined,
        });
        to = `/console/${session.id}`;
        if (aloud) talks?.start(session.id);
        return;
      }
      const { session } = await chat.createSession({
        harness,
        workspace: folder,
        ...(branch ? { worktree: branch.trim() } : {}),
        ...(where ? { host: where } : {}),
        ...(agent ? { actor_id: agent.id } : {}),
        ...(choice("model") ? { model: choice("model") } : {}),
        ...(choice("effort") ? { effort: choice("effort") } : {}),
        ...(choice("permission_mode")
          ? { permission_mode: choice("permission_mode") }
          : {}),
        ...(choice("approval_policy")
          ? { approval_policy: choice("approval_policy") }
          : {}),
        ...(choice("sandbox") ? { sandbox: choice("sandbox") } : {}),
      } as NewSession);
      // Its page shows the words on their way, and keeps them if they do not go.
      if (!empty)
        void chat.input(session.id, words, "queue", images, 0).catch(() => {});
      to = `/console/${session.id}`;
      if (aloud) talks?.start(session.id);
    });
    if (!started) return;
    write("");
    for (const { url } of picked) attachments.remove(url);
    sent?.();
    void navigate(to);
  };
  const found = (text.length > 1 && text.length < 40 && find?.(text)) || [];
  const [aimed, setAimed] = useState(-1);
  useEffect(() => setAimed(-1), [text]);
  const goTo = (path: string) => {
    write("");
    void navigate(path);
  };
  const select = (
    key: string,
    label: string,
    options: Record<string, string>,
    none = "As it is set",
  ) => (
    <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-[13px] text-muted-foreground">
      {label}
      <NativeSelect
        aria-label={label}
        value={choice(key)}
        onChange={(e) => setSet({ ...set, [key]: e.target.value })}
        className="h-8 w-full"
      >
        <NativeSelectOption value="">{none}</NativeSelectOption>
        {Object.entries(options).map(([value, name]) => (
          <NativeSelectOption key={value} value={value}>
            {name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  );
  const changed =
    Object.values(set).filter(Boolean).length +
    (branch ? 1 : 0) +
    (where ? 1 : 0);
  return (
    <div {...attachments.drop} data-bare className="group/box relative">
      {attachments.overlay}
      <Composer
        label="What to do"
        placeholder={
          agent || talk
            ? `Write to ${agent?.name ?? person?.name ?? group!.title}`
            : "What should be done?"
        }
        text={text}
        setText={write}
        extra={attachments.picked.length > 0}
        extraKept={attachments.kept}
        open
        busy={busy}
        box={box}
        blocked={!!attachments.error || !ready || (!folder && !talk)}
        textarea={{
          onPaste: (event) => {
            const images = [...event.clipboardData.files].filter((f) =>
              f.type.startsWith("image/"),
            );
            if (!images.length) return;
            event.preventDefault();
            attachments.add(images);
          },
          onKeyDown: (event) => {
            if (found.length && ["ArrowDown", "ArrowUp"].includes(event.key)) {
              event.preventDefault();
              return setAimed((at) =>
                Math.max(
                  -1,
                  Math.min(
                    found.length - 1,
                    at + (event.key === "ArrowDown" ? 1 : -1),
                  ),
                ),
              );
            }
            if (!sendsOnEnter(event.nativeEvent)) return;
            event.preventDefault();
            if (found[aimed]) return goTo(found[aimed].to);
            void send();
          },
        }}
        chips={attachments.chips}
        add={[
          {
            label: "Images",
            icon: <ImagePlusIcon />,
            take: () => picker.current?.click(),
          },
        ]}
        settings={
          <>
            <input
              ref={picker}
              type="file"
              accept={inputImageTypes.join(",")}
              multiple
              hidden
              onChange={(event) => {
                attachments.add(event.target.files ?? []);
                event.target.value = "";
              }}
            />
            {!page && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <button type="button" aria-label="With" className={chip} />
                  }
                >
                  {agent || person ? (
                    <ActorMark
                      kind={agent ? "agent" : "human"}
                      name={(agent ?? person)!.name}
                      className="size-4.5 text-[9px]"
                    />
                  ) : group ? (
                    <UsersIcon className="size-4" />
                  ) : (
                    <HarnessMark
                      harness={harness}
                      className="size-4.5 rounded-[4px] text-[7.5px]"
                    />
                  )}
                  <span className="truncate text-foreground">
                    {agent?.name ??
                      person?.name ??
                      group?.title ??
                      harnessLabels[harness]}
                  </span>
                  <ChevronDownIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="max-h-[70vh] w-60 overflow-y-auto"
                >
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="font-normal">
                      New session
                    </DropdownMenuLabel>
                    {harnesses
                      .filter((h) => !where || joinedHarnesses.includes(h))
                      .map((h) => (
                        <DropdownMenuItem key={h} onClick={() => pickWith(h)}>
                          <HarnessMark
                            harness={h}
                            className="size-5 rounded-[5px] text-[8px]"
                          />
                          {harnessLabels[h]}
                          {!agent && !talk && harness === h && (
                            <CheckIcon className="ml-auto" />
                          )}
                        </DropdownMenuItem>
                      ))}
                  </DropdownMenuGroup>
                  {agents.length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="font-normal">
                          Agents
                        </DropdownMenuLabel>
                        {agents.map((a) => (
                          <DropdownMenuItem
                            key={a.id}
                            onClick={() => pickWith(a.id)}
                          >
                            <ActorMark
                              kind="agent"
                              name={a.name}
                              className="size-5 text-[8.5px]"
                            />
                            {a.name}
                            {agent?.id === a.id && (
                              <CheckIcon className="ml-auto" />
                            )}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    </>
                  )}
                  {people.length + groups.length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="font-normal">
                          People and groups
                        </DropdownMenuLabel>
                        {people.map((a) => (
                          <DropdownMenuItem
                            key={a.id}
                            onClick={() => pickWith(a.id)}
                          >
                            <ActorMark
                              kind="human"
                              name={a.name}
                              className="size-5 text-[8.5px]"
                            />
                            {a.name}
                            {person?.id === a.id && (
                              <CheckIcon className="ml-auto" />
                            )}
                          </DropdownMenuItem>
                        ))}
                        {groups.slice(0, 6).map((c) => (
                          <DropdownMenuItem
                            key={c.id}
                            onClick={() => pickWith(`chat:${c.id}`)}
                          >
                            <UsersIcon className="mx-0.5" />
                            {c.title}
                            {group?.id === c.id && (
                              <CheckIcon className="ml-auto" />
                            )}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate("/chats/new")}>
                    <MessageSquarePlusIcon />
                    New group
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate("/org/hire")}>
                    <PlusIcon />
                    New agent
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {!talk && (
              <>
                {!page && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <button
                          type="button"
                          aria-label="Folder"
                          title={folder}
                          className={chip}
                        />
                      }
                    >
                      <FolderIcon />
                      <span
                        className={cn("truncate", !folder && "text-attention")}
                      >
                        {folder ? folderName(folder) : "Choose a folder"}
                      </span>
                      <ChevronDownIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-72">
                      {folders.slice(0, 7).map((path) => (
                        <DropdownMenuItem
                          key={path}
                          onClick={() =>
                            last.set({ ...kept, folder: path, host: there })
                          }
                        >
                          <FolderIcon />
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate">{folderName(path)}</span>
                            <span className="truncate text-[11.5px] text-faint">
                              {path}
                            </span>
                          </span>
                          {path === folder && <CheckIcon className="ml-auto" />}
                        </DropdownMenuItem>
                      ))}
                      {folders.length > 0 && <DropdownMenuSeparator />}
                      <DropdownMenuItem
                        onClick={() =>
                          // On one's own joined computer the folder is that computer's.
                          choose(places.find((c) => c.id === where)?.name)
                        }
                      >
                        <FolderOpenIcon />
                        Another folder…
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <Popover>
                  <PopoverTrigger
                    render={
                      <button
                        type="button"
                        aria-label="How it starts"
                        title="How it starts"
                        className={chip}
                      />
                    }
                  >
                    <SlidersHorizontalIcon />
                    {changed > 0 && (
                      <span className="tabular-nums">{changed}</span>
                    )}
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    className="flex w-84 flex-col gap-2.5"
                  >
                    <div className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-[13px] text-muted-foreground">
                      Model
                      <ModelSelect
                        models={models}
                        value={choice("model")}
                        custom={model?.custom}
                        none="As it is set"
                        disabled={busy || (catalog.loading && !catalog.data)}
                        onOpen={catalog.refresh}
                        onChange={(model) =>
                          setSet({ ...set, model, effort: "" })
                        }
                      />
                    </div>
                    {efforts && select("effort", "Effort", efforts.options)}
                    {harness === "claude-code" &&
                      select("permission_mode", "Permissions", claudeModes)}
                    {harness === "codex" &&
                      select(
                        "approval_policy",
                        "Approvals",
                        codexApprovalPolicies,
                      )}
                    {harness === "codex" &&
                      select("sandbox", "Sandbox", codexSandboxes)}
                    <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-[13px] text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <GitBranchIcon className="size-3.5" />
                        New branch
                      </span>
                      <Input
                        value={branch}
                        onChange={(e) => setBranch(e.target.value)}
                        placeholder="Work in the folder itself"
                        className="h-8 text-[13px]"
                      />
                    </label>
                    {places.length > 0 && (
                      <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-[13px] text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <MonitorIcon className="size-3.5" />
                          Computer
                        </span>
                        <NativeSelect
                          aria-label="Computer"
                          value={where}
                          onChange={(e) => setWhere(e.target.value)}
                          className="h-8 w-full"
                        >
                          {here && (
                            <NativeSelectOption value="">
                              {hosts?.find((h) => h.here)?.name ??
                                "This computer"}
                            </NativeSelectOption>
                          )}
                          {places.map((c) => (
                            <NativeSelectOption key={c.id} value={c.id}>
                              {c.name}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      </label>
                    )}
                    <CatalogStatus
                      catalog={catalog}
                      retry={catalog.refresh}
                      disabled={busy}
                    />
                  </PopoverContent>
                </Popover>
              </>
            )}
            {talk && (
              <button
                type="button"
                title="Meet"
                onClick={() =>
                  navigate(
                    `/meetings?${
                      (
                        group ??
                        directChat(chat.conversations, owner.id, person!.id)
                      )?.id.replace(/^/, "chat=") ?? "new"
                    }`,
                  )
                }
                className={chip}
              >
                <PhoneIcon />
                Meet
              </button>
            )}
          </>
        }
        error={
          attachments.error ||
          folderError ||
          (ready
            ? undefined
            : `${harnessLabels[harness]} has no account of yours on this computer.`)
        }
        send={() => void send()}
        voice={{ transcription: voice.available, hold: heldRecordings(BOX) }}
        talk={{
          on: false,
          start: talks && !talk && folder && (
            <TalkStart
              start={() => void send(true)}
              disabled={busy || !ready}
            />
          ),
          row: null,
        }}
      />
      {sheet}
      {page && (
        <div className="mt-8 flex flex-col gap-7">
          <section>
            <h2 className="mb-2.5 text-[13px] text-muted-foreground">With</h2>
            <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">
              {harnesses
                .filter((h) => !where || joinedHarnesses.includes(h))
                .map((h) => (
                  <button
                    key={h}
                    type="button"
                    aria-pressed={!agent && harness === h}
                    onClick={() => pickWith(h)}
                    className={cn(tile, "h-13 px-3")}
                  >
                    <HarnessMark
                      harness={h}
                      className="size-7 rounded-[7px] text-[10px]"
                    />
                    <span className="truncate">{harnessLabels[h]}</span>
                  </button>
                ))}
            </div>
            {agents.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {agents.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={agent?.id === a.id}
                    onClick={() => pickWith(a.id)}
                    className={cn(tile, "h-9 px-2.5 text-[13.5px]")}
                  >
                    <ActorMark
                      kind="agent"
                      name={a.name}
                      className="size-5 text-[9px]"
                    />
                    <span className="truncate">{a.name}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
          <section>
            <h2 className="mb-1.5 text-[13px] text-muted-foreground">Folder</h2>
            <div className="-mx-2.5 flex flex-col">
              {(!folder || folders.slice(0, 5).includes(folder)
                ? folders.slice(0, 5)
                : [folder, ...folders.slice(0, 4)]
              ).map((path) => (
                <button
                  key={path}
                  type="button"
                  aria-pressed={path === folder}
                  onClick={() =>
                    last.set({ ...kept, folder: path, host: there })
                  }
                  className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <FolderIcon className="size-4 shrink-0 text-faint" />
                  <span className="shrink-0">{folderName(path)}</span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] text-faint">
                    {path}
                  </span>
                  {path === folder && <CheckIcon className="size-4 shrink-0" />}
                </button>
              ))}
              <button
                type="button"
                onClick={() => choose(places.find((c) => c.id === where)?.name)}
                className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[14px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-none"
              >
                <FolderOpenIcon className="size-4 shrink-0" />
                Another folder…
              </button>
            </div>
          </section>
        </div>
      )}
      {found.length > 0 && (
        <ul
          aria-label="Already here"
          className={cn(
            "absolute inset-x-0 z-30 rounded-xl bg-popover p-1.5 shadow-[0_12px_40px_-12px_rgb(0_0_0/.3)] ring-1 ring-border",
            up ? "bottom-full mb-1.5" : "top-full mt-1.5",
          )}
        >
          {found.map((one, i) => (
            <li key={one.key}>
              <button
                type="button"
                data-aimed={i === aimed || undefined}
                onPointerEnter={() => setAimed(i)}
                onClick={() => goTo(one.to)}
                className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] data-aimed:bg-accent"
              >
                {one.mark}
                <span className="min-w-0 flex-1 truncate">{one.title}</span>
                <span className="shrink-0 text-[12.5px] text-faint">
                  {one.about}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
