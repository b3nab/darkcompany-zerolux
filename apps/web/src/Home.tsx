import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  CheckIcon,
  ChevronDownIcon,
  FolderIcon,
  FolderOpenIcon,
  GitBranchIcon,
  ImagePlusIcon,
  MonitorIcon,
  PlusIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  accountReady,
  agentSettingFields,
  claudeModes,
  codexApprovalPolicies,
  codexSandboxes,
  draftOf,
  folderName,
  harnessLabels,
  inputImageTypes,
  joinedHarnesses,
  memberTone,
  ownComputers,
  recentFolders,
  saveDraft,
  startsHere,
  useFollowedDraft,
  useHostAccounts,
  useMeetings,
  useSessionCatalog,
  useVoice,
} from "@zerolux/chat";
import type { Chat, Harness, Host, NewSession, Perform } from "@zerolux/chat";
import { activeActors } from "./api";
import type { Actor, Workspace } from "./api";
import { Deck, waitingFor } from "./Deck";
import { LiveTile } from "./LiveTile";
import { sendsOnEnter } from "./ChatView";
import { imageOf } from "./Console";
import { draftFiles, heldRecordings } from "./draft-files";
import { useFolderChoice } from "./folder-input";
import { HeadEnd, HeadStart } from "./panes";
import { last } from "./new-work";
import { useTypeInto } from "./type-into";
import { Composer } from "@/components/composer";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { useSessionImages } from "@/components/session-images";
import { Button, buttonVariants } from "@/components/ui/button";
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

/**
 * What to do, for whom and where: writing it starts it. A harness starts a session of its own
 * in the folder; an agent goes on in its main one.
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
  sent,
}: {
  chat: Chat;
  actors: Actor[];
  hosts?: Host[];
  owner: Actor;
  owns: boolean;
  busy: boolean;
  perform: Perform;
  autoFocus?: boolean;
  /** Told once the work has begun, as to close what it was written in. */
  sent?: () => void;
}) {
  const navigate = useNavigate();
  const kept = last.use();
  const agents = actors.filter(
    (a) => a.kind === "agent" && a.owner_id === owner.id,
  );
  const agent = agents.find((a) => a.id === kept.with);
  const harness: Harness =
    agent?.harness ?? (harnesses.find((h) => h === kept.with) || "claude-code");
  const folders = recentFolders(chat.sessions);
  const folder = kept.folder || agent?.folder || folders[0] || "";
  const {
    choose,
    sheet,
    error: folderError,
  } = useFolderChoice(folder, (path) =>
    last.set({ ...last.current(), folder: path }),
  );
  const [text, setText] = useState(() => draftOf(BOX));
  useFollowedDraft(BOX, setText);
  const write = (next: string) => {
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
    const timer = setTimeout(
      () => box.current?.focus({ preventScroll: true }),
      40,
    );
    return () => clearTimeout(timer);
  }, [autoFocus]);
  const voice = useVoice();
  // How it starts besides: each harness's own choices, left to it until one is made.
  const computers = ownComputers(hosts, owner.id);
  const here = startsHere(hosts, owner.id, owns);
  const [where, setWhere] = useState(here ? "" : (computers[0]?.id ?? ""));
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
  const [, efforts] = agentSettingFields(
    harness,
    models,
    choice("model") || agent?.model,
  );
  const guestOn = hosts?.find(
    (h) => h.here && h.open && h.person_id !== owner.id,
  )?.id;
  const { accounts } = useHostAccounts(guestOn);
  const ready = !guestOn || where !== "" || accountReady(accounts, harness);
  const pickWith = (id: string) => {
    last.set({
      with: id,
      folder: agents.find((a) => a.id === id)?.folder ?? last.current().folder,
    });
    setSet({});
  };
  const send = async () => {
    const words = text.trim();
    if ((!words && !attachments.picked.length) || busy || !ready) return;
    const picked = attachments.picked;
    let to = "";
    const started = await perform(async () => {
      const images = await Promise.all(picked.map(({ file }) => imageOf(file)));
      if (agent && !branch && !where) {
        const { session } = await chat.inputAgent(agent.id, words, {
          images,
          folder:
            kept.folder && kept.folder !== agent.folder
              ? kept.folder
              : undefined,
        });
        to = `/console/${session.id}`;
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
      void chat.input(session.id, words, "queue", images, 0).catch(() => {});
      to = `/console/${session.id}`;
    });
    if (!started) return;
    write("");
    for (const { url } of picked) attachments.remove(url);
    sent?.();
    void navigate(to);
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
        placeholder={agent ? `Write to ${agent.name}` : "What should be done?"}
        text={text}
        setText={write}
        extra={attachments.picked.length > 0}
        extraKept={attachments.kept}
        open
        busy={busy}
        box={box}
        blocked={!!attachments.error || !ready || !folder}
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
            if (!sendsOnEnter(event.nativeEvent)) return;
            event.preventDefault();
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
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button type="button" aria-label="With" className={chip} />
                }
              >
                {agent ? (
                  <ActorMark
                    kind="agent"
                    name={agent.name}
                    className="size-4.5 text-[8px]"
                  />
                ) : (
                  <HarnessMark
                    harness={harness}
                    className="size-4.5 rounded-[4px] text-[7.5px]"
                  />
                )}
                <span className="truncate text-foreground">
                  {agent?.name ?? harnessLabels[harness]}
                </span>
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="font-normal">
                    A new session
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
                        {!agent && harness === h && (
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
                        An agent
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
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate("/org/hire")}>
                  <PlusIcon />
                  Hire an agent
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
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
                <span className={cn("truncate", !folder && "text-attention")}>
                  {folder ? folderName(folder) : "Choose a folder"}
                </span>
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                {folders.slice(0, 7).map((path) => (
                  <DropdownMenuItem
                    key={path}
                    onClick={() => last.set({ ...kept, folder: path })}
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
                <DropdownMenuItem onClick={choose}>
                  <FolderOpenIcon />
                  Another folder…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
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
                {changed > 0 && <span className="tabular-nums">{changed}</span>}
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="flex w-84 flex-col gap-2.5"
              >
                {select(
                  "model",
                  "Model",
                  Object.fromEntries(models.map((m) => [m.value, m.label])),
                )}
                {efforts && select("effort", "Effort", efforts.options)}
                {harness === "claude-code" &&
                  select("permission_mode", "Permissions", claudeModes)}
                {harness === "codex" &&
                  select("approval_policy", "Approvals", codexApprovalPolicies)}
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
                {computers.length > 0 && (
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
                          {hosts?.find((h) => h.here)?.name ?? "This computer"}
                        </NativeSelectOption>
                      )}
                      {computers.map((c) => (
                        <NativeSelectOption key={c.id} value={c.id}>
                          {c.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </label>
                )}
                {catalog.error && (
                  <p className="text-xs text-attention">{catalog.error}</p>
                )}
              </PopoverContent>
            </Popover>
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
      />
      {sheet}
    </div>
  );
}

/** Where one begins: what to do, what waits for the person one at a time, and what goes on now. */
export function Home({
  workspace,
  chat,
  owner,
  owns,
  hosts,
  busy,
  perform,
  beside,
}: {
  workspace: Workspace;
  chat: Chat;
  owner: Actor;
  owns: boolean;
  hosts?: Host[];
  busy: boolean;
  perform: Perform;
  beside: (path: string) => void;
}) {
  const actors = activeActors(workspace.actors);
  const { meetings } = useMeetings(true);
  const name = (id: string) =>
    actors.find((a) => a.id === id)?.name ?? "Former member";
  const waits = waitingFor(chat, owner.id).length;
  const working = chat.sessions
    .filter((s) => !s.archived_at && s.activity === "working")
    .filter(
      (s) =>
        !chat.approvals.some(
          (a) => a.status === "pending" && a.session_id === s.id,
        ),
    )
    .sort((a, b) => a.created_at - b.created_at);
  const quiet = !waits && !meetings.length && !working.length;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 px-3">
        <HeadStart />
        <Link
          to="/org"
          aria-label="Who is in"
          title="Who is in"
          className="ml-auto flex items-center -space-x-1.5 rounded-full p-1 transition-colors hover:bg-accent"
        >
          {actors.slice(0, 7).map((a) => {
            const tone = memberTone(a, owner.id, chat);
            return (
              <span
                key={a.id}
                title={a.name}
                className={cn(
                  "rounded-full ring-2 ring-background transition-opacity",
                  a.kind === "agent" && "rounded-[30%]",
                  (tone === "off" || tone === "idle") && "opacity-40 grayscale",
                )}
              >
                <ActorMark
                  kind={a.kind}
                  name={a.name}
                  className="size-6 bg-background text-[11px]"
                />
              </span>
            );
          })}
        </Link>
        <HeadEnd />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          className={cn(
            "mx-auto flex max-w-3xl flex-col gap-9 px-5 pb-16",
            quiet ? "pt-[24vh]" : "pt-[5vh]",
          )}
        >
          <NewWork
            chat={chat}
            actors={actors}
            hosts={hosts}
            owner={owner}
            owns={owns}
            busy={busy}
            perform={perform}
            autoFocus
          />
          {meetings.map((meeting) => (
            <Link
              key={meeting.id}
              to={`/meetings?room=${meeting.id}`}
              className="-my-3 flex h-12 items-center gap-3 rounded-2xl pr-2 pl-4 ring-1 ring-border transition-colors hover:bg-accent"
            >
              <span className="relative flex size-2">
                <span className="absolute inset-0 animate-ping rounded-full bg-success/60 motion-reduce:animate-none" />
                <span className="size-2 rounded-full bg-success" />
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px]">
                <span className="font-medium">{meeting.title}</span>
                <span className="ml-2.5 text-muted-foreground">
                  {meeting.participants.map(name).join(", ")}
                </span>
              </span>
              <span
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Join
              </span>
            </Link>
          ))}
          <Deck
            chat={chat}
            actors={workspace.actors}
            me={owner.id}
            busy={busy}
            perform={perform}
          />
          {working.length > 0 && (
            <section aria-label="Working now" className="flex flex-col gap-2">
              <h2 className="flex h-7 items-center px-1 text-[13px] text-muted-foreground">
                {working.length === 1
                  ? "One at work"
                  : `${working.length} at work`}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {working.slice(0, 8).map((session) => (
                  <LiveTile
                    key={session.id}
                    session={session}
                    chat={chat}
                    actors={actors}
                    perform={perform}
                    beside={beside}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
