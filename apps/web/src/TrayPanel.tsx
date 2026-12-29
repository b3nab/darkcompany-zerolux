import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  RotateCwIcon,
  SquareArrowOutUpRightIcon,
} from "lucide-react";
import {
  ago,
  ApiError,
  AuthConnection,
  briefAgo,
  connectRealtime,
  dayAndTime,
  errorMessage,
  headline,
  limitName,
  money,
  multiWorkspace,
  permissionShown,
  planStatus,
  planTitle,
  providerNames,
  questionsOf,
  readSubscriptions,
  redeemReset,
  request,
  requiresSignIn,
  resetsAt,
  resetsIn,
  scopeLabels,
  scopesOf,
  setKernelUrl,
  signedOut,
  stale,
  useUiPieces,
  whoAmI,
} from "@zerolux/chat";
import type {
  Actor,
  Approval,
  ApprovalScope,
  ChatSession,
  Host,
  HostAccounts,
  PlanLimit,
  ResetCredit,
  ResetOutcome,
  Subscription,
  Workspace,
} from "@zerolux/chat";
import { cn } from "cn";
import {
  onTray,
  trayCredential,
  trayHide,
  trayNewWindow,
  trayNotify,
  trayOpen,
  trayReport,
  trayResize,
  trayWorkspaces,
} from "./tray";
import type { TrayReport, TrayWorkspace } from "./tray";
import { Mark } from "./components/brand";
import { ExtensionView, PageGo } from "./extension-view";
import { inkOf, LimitLine, PlanMark } from "./Plan";
import { ActorMark } from "./components/presence";
import { HarnessMark } from "./components/profile";
import { Button } from "./components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { Kbd } from "./components/ui/kbd";
import { TrayUpdate } from "./Updates";
import {
  connectionStatus,
  reachabilityAfter,
  type Reachability,
} from "./connection-status";

/** A workspace as the panel hears it. */
interface Heard {
  live: boolean;
  reach?: Reachability;
  actors: Actor[];
  sessions: ChatSession[];
  /** What its sessions ask of you, oldest first. */
  approvals: Approval[];
  /** None where its kernel has no subscriptions to give. */
  subscriptions?: Subscription[];
  /** Reads them again now, from their providers. */
  readPlans?: () => Promise<unknown>;
  /** The person heard, once known. */
  me?: string;
  /** The kernel's computer and your accounts on it, read once a session of yours lost one. */
  here?: { host: string; accounts: HostAccounts };
  error?: string;
}

/** A request with the workspace it comes from. */
export interface Waiting {
  workspace: TrayTarget;
  approval: Approval;
  agent: string;
  session?: ChatSession;
}

const SUBSCRIPTIONS_EVERY = 5 * 60_000;
const notFound = (error: unknown) =>
  error instanceof ApiError && error.status === 404;

/**
 * A workspace the panel hears: one of an open ZeroLux's, at its base, with the ZeroLux's
 * sign-in.
 */
interface TrayTarget extends TrayWorkspace {
  /** The ZeroLux and the workspace. */
  key: string;
  /** The workspace's pages, in its window: `/w/<id>`, or the root of an older kernel. */
  page: string;
  connection: AuthConnection;
  signIn: boolean;
}

/**
 * An open ZeroLux, signed in as its windows are: its workspaces, each to hear. The panel never
 * signs in or out.
 */
function Discover({
  instance,
  attempt,
  found,
}: {
  instance: TrayWorkspace;
  attempt: number;
  found: (profile: string, targets: TrayTarget[], error?: string) => void;
}) {
  const { kernel, profile, workspace: id } = instance;
  useEffect(() => {
    let stopped = false;
    const connection = new AuthConnection(kernel, id ?? undefined, {
      read: () => trayCredential(profile, id ?? ""),
      write: async () => {},
    });
    void (async () => {
      try {
        const { health, identity } = await connection.restore();
        if (requiresSignIn(health) && !identity) {
          if (!stopped) found(profile, [], "Sign in from its window");
          return;
        }
        const workspaces = await connection.workspaces();
        const multi = multiWorkspace(health);
        if (!stopped)
          found(
            profile,
            workspaces.map((workspace) => ({
              ...instance,
              key: `${profile}|${workspace.id}`,
              name: workspace.name,
              kernel: workspace.base,
              page: multi ? `/w/${encodeURIComponent(workspace.id)}` : "",
              connection,
              signIn: requiresSignIn(health),
            })),
          );
      } catch (error) {
        if (!stopped) found(profile, [], errorMessage(error));
      }
    })();
    return () => {
      stopped = true;
      connection.dispose();
    };
    // `found` only reports.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kernel, profile, id, attempt]);
  return null;
}

/**
 * One workspace, heard at its base: its people and agents, its sessions, the requests of the
 * sessions that are yours, and the subscriptions of its computer.
 */
function Hear({
  workspace,
  heard,
}: {
  workspace: TrayTarget;
  heard: (key: string, state: Heard) => void;
}) {
  const { kernel, key, connection, signIn } = workspace;
  useEffect(() => {
    let stopped = false;
    let state: Heard = { live: false, actors: [], sessions: [], approvals: [] };
    let me: string | undefined;
    let snapshotReady = false;
    let latestRead = 0;
    const set = (next: Partial<Heard>) => {
      state = { ...state, ...next };
      if (!stopped) heard(key, state);
    };
    const mine = (approvals: Approval[], sessions: ChatSession[]) =>
      approvals
        .filter(
          (approval) =>
            approval.status === "pending" &&
            sessions.find((s) => s.id === approval.session_id)?.owner_id === me,
        )
        .sort((a, b) => a.created_at - b.created_at);
    const readSessions = () =>
      request<{ sessions: ChatSession[] }>(kernel, "/sessions").then(
        ({ sessions }) => sessions,
      );
    const readApprovals = () =>
      request<{ approvals: Approval[] }>(kernel, "/chat/approvals").then(
        ({ approvals }) => approvals,
      );
    // A session of yours failed because a sign-in of its harness was gone: whether it still is.
    async function readAccounts() {
      try {
        const { hosts } = await request<{ hosts: Host[] }>(kernel, "/hosts");
        const here = hosts.find((host) => host.here);
        if (!here) return set({ here: undefined });
        const { accounts } = await request<{ accounts: HostAccounts }>(
          kernel,
          `/hosts/${encodeURIComponent(here.id)}/accounts`,
        );
        set({ here: { host: here.id, accounts } });
      } catch {
        // Unknown: what was read last stays.
      }
    }
    const sessionsRead = (sessions: ChatSession[]) => {
      if (
        sessions.some(
          (session) =>
            session.last_error === "signed_out" && session.owner_id === me,
        )
      )
        void readAccounts();
    };
    const readPlans = (refresh = false) =>
      readSubscriptions(kernel, refresh).then(
        (subscriptions) => set({ subscriptions }),
        (error: unknown) =>
          notFound(error) && set({ subscriptions: undefined }),
      );
    state.readPlans = () => readPlans(true);
    async function readAll() {
      const sequence = ++latestRead;
      try {
        const [identity, { actors }, sessions, approvals] = await Promise.all([
          signIn ? connection.identity(kernel) : null,
          request<Workspace>(kernel, "/workspace"),
          readSessions(),
          readApprovals(),
        ]);
        if (stopped || sequence !== latestRead) return;
        me = whoAmI(identity, actors, signIn).me?.id;
        snapshotReady = true;
        set({
          me,
          reach: "reachable",
          actors,
          sessions,
          approvals: mine(approvals, sessions),
          error: undefined,
        });
        sessionsRead(sessions);
      } catch (error) {
        await failed(error, sequence);
      }
      if (!stopped) await readPlans();
    }
    async function readRequests() {
      if (!snapshotReady) return readAll();
      const sequence = ++latestRead;
      try {
        const [sessions, approvals] = await Promise.all([
          readSessions(),
          readApprovals(),
        ]);
        if (stopped || sequence !== latestRead) return;
        set({
          sessions,
          reach: "reachable",
          approvals: mine(approvals, sessions),
          error: undefined,
        });
        sessionsRead(sessions);
      } catch (error) {
        await failed(error, sequence);
      }
    }
    async function failed(error: unknown, sequence: number) {
      if (stopped || sequence !== latestRead) return;
      const reach = await reachabilityAfter(error, kernel);
      if (!stopped && sequence === latestRead)
        set({ reach, error: errorMessage(error) });
    }
    void readAll();
    const plans = setInterval(() => void readPlans(), SUBSCRIPTIONS_EVERY);
    const stop = connectRealtime({
      kernel,
      event: (event) => {
        if (
          event.type === "approval.changed" ||
          event.type === "session.changed"
        )
          void readRequests();
        else if (event.type === "subscriptions.changed")
          set({ subscriptions: event.subscriptions });
        else if (event.type === "accounts.changed") void readAccounts();
        else if (event.type === "session.output") {
          // How a record now ends rides on its notice: a new turn clears a sign-in failure.
          const {
            session_id,
            end: _,
            type: __,
            event_id: ___,
            ...tail
          } = event;
          set({
            sessions: state.sessions.map((session) =>
              session.id === session_id ? { ...session, ...tail } : session,
            ),
          });
        }
      },
      sync: () => void readAll(),
      readWhileDisconnected: readRequests,
      status: (status) => set({ live: status === "live" }),
    });
    return () => {
      stopped = true;
      clearInterval(plans);
      stop();
    };
    // `heard` only reports.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kernel, key, connection, signIn]);
  return null;
}

/**
 * The sign-ins a person's running sessions on the kernel's computer wait for, each once, with a
 * session to make it from.
 */
export function lostSignIns(
  state: Pick<Heard, "sessions" | "me" | "here"> | undefined,
) {
  const waits = new Map<string, { label: string; session: string }>();
  for (const session of state?.sessions ?? []) {
    if (
      session.status === "stopped" ||
      session.owner_id !== state!.me ||
      (session.host_id && session.host_id !== state!.here?.host)
    )
      continue;
    const gone = signedOut(session, state!.here?.accounts);
    if (gone && !waits.has(gone.label))
      waits.set(gone.label, { label: gone.label, session: session.id });
  }
  return [...waits.values()];
}

/** Where a request is answered in the app: its chat, else its session. */
const pageOf = (approval: Approval) =>
  approval.conversation_id
    ? `/chats/${approval.conversation_id}`
    : `/console/${approval.session_id}`;

/** A question answered with one tap: one question, one answer among its options. */
const quickAnswers = (approval: Approval) => {
  const questions = questionsOf(approval);
  const [only] = questions;
  return questions.length === 1 && only && !only.multiple && only.options.length
    ? only.options.map((option) => option.label)
    : undefined;
};

const shortScopes: Record<ApprovalScope, string> = {
  once: "Allow once",
  session: "This session",
  always: "Always",
};

/** What can be answered without opening the app, as Linux's menu offers it. */
export function choicesOf(approval: Approval) {
  if (approval.kind === "permission")
    return [
      ...scopesOf(approval).map((scope) => ({
        id: scope,
        label: scopeLabels[scope],
      })),
      { id: "deny", label: "Deny" },
    ];
  return (quickAnswers(approval) ?? []).map((label, at) => ({
    id: `answer:${at}`,
    label,
  }));
}

const plainKey = (event: React.KeyboardEvent) =>
  !event.defaultPrevented &&
  !event.nativeEvent.isComposing &&
  !event.repeat &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey;

export function TrayRequest({
  waiting,
  several = false,
  answer,
  open,
}: {
  waiting: Waiting;
  /** More than one workspace is heard: each request says its own. */
  several?: boolean;
  answer: (choice: string) => void;
  open: () => void;
}) {
  const { approval, agent, session, workspace } = waiting;
  const shown =
    approval.kind === "permission" ? permissionShown(approval) : undefined;
  const scopes = scopesOf(approval);
  const answers = quickAnswers(approval);
  const question = questionsOf(approval)[0];
  const said = shown ? shown.text : question?.question || approval.summary;
  const agents = !!session?.actor_id || !session;
  // Only the card itself owns these shortcuts. Its buttons keep their native actions.
  function decide(event: React.KeyboardEvent<HTMLElement>) {
    // Holding Enter on a button would otherwise fire its native click again.
    if (
      event.key === "Enter" &&
      event.repeat &&
      (event.target as HTMLElement).closest("button")
    ) {
      event.preventDefault();
      return;
    }
    if (
      event.target !== event.currentTarget ||
      event.currentTarget !== document.activeElement ||
      approval.kind !== "permission" ||
      !plainKey(event)
    )
      return;
    if (event.key === "Enter" && scopes.includes("once")) {
      event.preventDefault();
      answer("once");
    } else if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      answer("deny");
    }
  }
  return (
    <article
      data-request={approval.id}
      tabIndex={-1}
      onKeyDown={decide}
      className="group/request rounded-lg py-2.5 pr-2.5 pl-2 outline-none focus:bg-accent/60"
    >
      <button
        type="button"
        onClick={open}
        className="flex w-full min-w-0 items-start gap-2.5 text-left"
      >
        {agents ? (
          <ActorMark
            kind="agent"
            name={agent}
            className="mt-px size-7 text-[12px]"
          />
        ) : (
          <HarnessMark
            harness={session.harness}
            className="mt-px size-7 rounded-lg bg-accent"
          />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline gap-2">
            <span className="truncate text-[13.5px] font-medium">
              {session?.title || agent}
            </span>
            <span className="ml-auto shrink-0 text-[12px] text-faint tabular-nums">
              {several && `${workspace.name} · `}
              {briefAgo(approval.created_at, Date.now())}
            </span>
          </span>
          <span className="line-clamp-3 text-[13px] text-attention">
            {!shown
              ? said
              : agents
                ? `${agent} ${shown.wants}`
                : shown.wants.replace(/^./, (first) => first.toUpperCase())}
          </span>
        </span>
      </button>
      {shown && (shown.command || shown.cwd || shown.files || shown.text) && (
        <div className="mt-1.5 ml-9.5 flex flex-col gap-1 text-[12.5px] text-muted-foreground">
          {shown.command && (
            <pre className="rounded-md bg-foreground/6 px-2.5 py-1.5 font-mono text-[12px] [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground">
              {shown.command}
            </pre>
          )}
          {shown.cwd && <span className="truncate">in {shown.cwd}</span>}
          {shown.files?.map((file) => (
            <span key={file.path} className="flex gap-2 font-mono text-[12px]">
              <span className="min-w-0 flex-1 truncate">{file.path}</span>
              {file.added !== undefined && (
                <span className="text-success">+{file.added}</span>
              )}
              {file.removed !== undefined && (
                <span className="text-destructive">−{file.removed}</span>
              )}
            </span>
          ))}
          {shown.text && (
            <span className="line-clamp-3 break-words">{shown.text}</span>
          )}
        </div>
      )}
      <div className="mt-2 ml-9.5 flex flex-wrap items-center gap-1.5">
        {approval.kind === "permission" ? (
          <>
            {scopes.map((scope) => (
              <Button
                key={scope}
                size="xs"
                variant={scope === "once" ? "default" : "outline"}
                onClick={() => answer(scope)}
              >
                {shortScopes[scope]}
                {scope === "once" && (
                  <Kbd className="hidden h-4 bg-transparent group-focus/request:inline-flex">
                    ⏎
                  </Kbd>
                )}
              </Button>
            ))}
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              onClick={() => answer("deny")}
            >
              Deny
              <Kbd className="hidden h-4 bg-transparent group-focus/request:inline-flex">
                ⌫
              </Kbd>
            </Button>
          </>
        ) : (
          <>
            {answers?.map((label, at) => (
              <Button
                key={label}
                size="xs"
                variant="outline"
                onClick={() => answer(`answer:${at}`)}
              >
                {label}
              </Button>
            ))}
            <Button
              size="xs"
              variant={answers ? "ghost" : "default"}
              onClick={open}
            >
              {answers ? "Other…" : "Answer…"}
            </Button>
          </>
        )}
      </div>
    </article>
  );
}

function Meter({ limit, now }: { limit: PlanLimit; now: number }) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)_38px_52px] items-center gap-2.5 text-[12.5px]">
      <span className="truncate text-muted-foreground">{limitName(limit)}</span>
      <LimitLine limit={limit} name={limitName(limit)} now={now} />
      <span className={cn("text-right tabular-nums", inkOf(limit))}>
        {Math.round(limit.percent)}%
      </span>
      {/* When it starts again: how long from now; the day on hover. */}
      <span
        title={
          limit.resets_at ? `Resets ${resetsAt(limit.resets_at)}` : undefined
        }
        className="text-right text-faint tabular-nums"
      >
        {limit.resets_at && resetsIn(limit.resets_at, now)}
      </span>
    </div>
  );
}

type PlanStatus = ReturnType<typeof planStatus>;

const statusTones: Record<PlanStatus["kind"], string> = {
  reached: "text-destructive",
  runs_out: "text-warning",
  lasts: "text-muted-foreground",
  unknown: "",
};

/** A plan's one state in words: which limit is reached or runs out, and when. */
function statusLine({ kind, limit, at }: PlanStatus) {
  const name = limit ? limitName(limit) : "";
  if (kind === "reached")
    return name ? `${name} limit reached` : "Limit reached";
  if (kind === "runs_out" && at) return `${name} runs out ${dayAndTime(at)}`;
  return kind === "lasts" ? "Lasts until reset" : "";
}

const resetOutcomes: Record<Exclude<ResetOutcome, "reset">, string> = {
  nothing_to_reset: "Nothing to reset",
  no_credit: "No reset left",
  already_redeemed: "Already used",
};

/**
 * A plan's earned resets, each with what it does and when it expires. Using one spends it, so
 * Use asks once more.
 */
function PlanResets({
  subscription,
  kernel,
  now,
  read,
}: {
  subscription: Subscription;
  kernel: string;
  now: number;
  read?: () => Promise<unknown>;
}) {
  const [asking, setAsking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const { available = 0, credits = [] } = subscription.resets ?? {};
  if (!available) return null;
  // A plan that says how many it has but not which: the next one is used.
  const rows: (Partial<ResetCredit> & { id: string })[] = credits.length
    ? credits
    : [{ id: "", title: available === 1 ? "1 reset" : `${available} resets` }];
  const use = (credit: string) => {
    setBusy(true);
    setNote("");
    redeemReset(subscription.id, credit || undefined, kernel)
      .then(
        // What it did shows at once: the plans are read again, whatever notice comes.
        (outcome) => {
          if (outcome !== "reset") setNote(resetOutcomes[outcome]);
          return read?.();
        },
        (error: unknown) => setNote(errorMessage(error)),
      )
      .finally(() => {
        setBusy(false);
        setAsking(undefined);
      });
  };
  return (
    <ul aria-label="Resets" className="mt-2 flex flex-col gap-2 pl-6.5">
      {rows.map((credit) => (
        <li key={credit.id} className="flex items-center gap-2 text-[12.5px]">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{credit.title ?? "Reset"}</span>
            {(credit.description || credit.expires_at) && (
              <span className="truncate text-[12px] text-faint">
                {[
                  credit.description,
                  credit.expires_at && (
                    <span
                      key="expires"
                      title={resetsAt(credit.expires_at)}
                    >{`Expires in ${resetsIn(credit.expires_at, now)}`}</span>
                  ),
                ]
                  .filter(Boolean)
                  .flatMap((part, at) => (at ? [" · ", part] : [part]))}
              </span>
            )}
          </span>
          {asking === credit.id ? (
            <>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => setAsking(undefined)}
              >
                Cancel
              </Button>
              <Button size="xs" disabled={busy} onClick={() => use(credit.id)}>
                Use now
              </Button>
            </>
          ) : (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => setAsking(credit.id)}
            >
              Use
            </Button>
          )}
        </li>
      ))}
      {note && <li className="text-[11.5px] text-destructive">{note}</li>}
    </ul>
  );
}

/**
 * A plan: its provider's name for it, its one state, and its main limit; a click away the other
 * limits, extra usage and the resets to use. A reading that is old or failed says so, with the
 * way to read again.
 */
export function TrayPlan({
  subscription,
  kernel,
  now,
  read,
}: {
  subscription: Subscription;
  kernel: string;
  now: number;
  /** Reads the plans again now. */
  read?: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const main = headline(subscription);
  const status = planStatus(subscription, now);
  const line = statusLine(status);
  const extra = subscription.extra_usage;
  return (
    <div className={cn("rounded-lg px-2", open && "pb-2.5")}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${providerNames[subscription.provider]} ${planTitle(subscription)}`}
        onClick={() => setOpen(!open)}
        className="group -mx-2 flex h-9 w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors hover:bg-accent"
      >
        <PlanMark plan={subscription} className="size-4 shrink-0" />
        <span className="shrink-0">
          {providerNames[subscription.provider]} {planTitle(subscription)}
        </span>
        {main && !open && (
          <>
            <LimitLine
              limit={main}
              name={limitName(main)}
              now={now}
              className="ml-auto w-16"
            />
            <span className={cn("w-9 text-right tabular-nums", inkOf(main))}>
              {Math.round(main.percent)}%
            </span>
          </>
        )}
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-faint transition-transform",
            open && "ml-auto rotate-90",
          )}
        />
      </button>
      {line && (open || status.kind !== "lasts") && (
        <p
          data-status={status.kind}
          className={cn(
            "pb-1.5 pl-6.5 text-[12.5px]",
            statusTones[status.kind],
          )}
        >
          {line}
        </p>
      )}
      {open && (
        <div className="flex flex-col gap-2 pl-6.5">
          {subscription.limits.map((limit) => (
            <Meter
              key={`${limit.kind}:${limit.label}`}
              limit={limit}
              now={now}
            />
          ))}
        </div>
      )}
      {open && (
        <>
          {((extra?.enabled && extra.used !== null) ||
            subscription.credits) && (
            <div className="mt-2 flex flex-col gap-1 pl-6.5 text-[12.5px] text-faint">
              {extra?.enabled && extra.used !== null && (
                <span>
                  Extra usage {money(extra.used, extra.currency)}
                  {extra.limit !== null &&
                    ` of ${money(extra.limit, extra.currency)}`}{" "}
                  this month
                </span>
              )}
              {subscription.credits && (
                <span>
                  Credits{" "}
                  {subscription.credits.unlimited
                    ? "unlimited"
                    : (subscription.credits.balance ?? "none")}
                </span>
              )}
            </div>
          )}
          <PlanResets
            subscription={subscription}
            kernel={kernel}
            now={now}
            read={read}
          />
        </>
      )}
      {stale(subscription, now) && (
        <p className="flex items-center gap-1 pl-6.5 text-[12.5px] text-faint">
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              subscription.error && "text-warning",
            )}
            title={subscription.error ?? undefined}
          >
            {subscription.error ?? `Read ${ago(subscription.updated_at, now)}`}
          </span>
          {read && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Read again"
              title="Read again"
              disabled={reading}
              onClick={() => {
                setReading(true);
                void read().finally(() => setReading(false));
              }}
            >
              <RotateCwIcon className={cn(reading && "animate-spin")} />
            </Button>
          )}
        </p>
      )}
    </div>
  );
}

/** The rows the workspace's extensions bring to the panel, such as the next meeting. */
function TrayRows({ kernel, profile }: { kernel: string; profile: string }) {
  const pieces = useUiPieces("tray", kernel);
  // A row that goes to a page opens the workspace's window on it.
  const go = useCallback(
    (address: string) => void trayOpen(profile, address),
    [profile],
  );
  return (
    <PageGo.Provider value={go}>
      {pieces.map((piece) => (
        <div
          key={`${piece.extension}/${piece.name}`}
          className="px-3.5 py-2.5 text-[13px]"
        >
          <ExtensionView piece={piece} context={{}} />
        </div>
      ))}
    </PageGo.Provider>
  );
}

/**
 * The tray's panel: what every open workspace asks of you, answered here or opened in the app,
 * and how much of each subscription is used. It stays loaded while hidden to keep the tray
 * menu and system notifications current.
 */
export function TrayPanel() {
  const [instances, setInstances] = useState<TrayWorkspace[]>([]);
  // Each open ZeroLux's workspaces, or why they cannot be heard.
  const [found, setFound] = useState<
    Record<string, { targets: TrayTarget[]; error?: string }>
  >({});
  const [heard, setHeard] = useState<Record<string, Heard>>({});
  const [attempts, setAttempts] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const panel = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const read = () =>
      trayWorkspaces().then(setInstances, (e: unknown) =>
        setError(errorMessage(e)),
      );
    void read();
    const ticking = setInterval(() => setNow(Date.now()), 30_000);
    const stop = onTray("zerolux-tray-workspaces", () => void read());
    return () => {
      clearInterval(ticking);
      stop();
    };
  }, []);

  const workspaces = instances.flatMap(
    (instance) => found[instance.profile]?.targets ?? [],
  );
  const active = workspaces.find((w) => w.active) ?? workspaces[0];
  // Extensions' rows read the workspace in front, as its own pages read theirs.
  setKernelUrl(active?.kernel ?? "");
  // The workspace in front first, then the others in their order.
  const ordered = useMemo(
    () =>
      [...workspaces].sort(
        (a, b) => Number(b === active) - Number(a === active),
      ),
    [workspaces, active],
  );
  const waiting: Waiting[] = ordered.flatMap((workspace) => {
    const state = heard[workspace.key];
    return (state?.approvals ?? []).map((approval) => ({
      workspace,
      approval,
      agent:
        state?.actors.find((a) => a.id === approval.actor_id)?.name ??
        "An agent",
      session: state?.sessions.find((s) => s.id === approval.session_id),
    }));
  });
  // Each subscription once, however many workspaces of this computer give it.
  const plans = [
    ...new Map(
      ordered.flatMap((workspace) =>
        (heard[workspace.key]?.subscriptions ?? []).map(
          (subscription) =>
            [
              subscription.id,
              {
                subscription,
                kernel: workspace.kernel,
                read: heard[workspace.key]?.readPlans,
              },
            ] as const,
        ),
      ),
    ).values(),
  ];
  const lost = ordered.flatMap((workspace) =>
    lostSignIns(heard[workspace.key]).map((sign) => ({ workspace, ...sign })),
  );
  // The header names the active workspace, so its dot must describe that workspace too.
  const selected = active ? heard[active.key] : undefined;
  const live = selected?.live === true;
  const connection = connectionStatus(selected?.reach ?? "unknown", live);

  async function answer(item: Waiting, choice: string) {
    const { approval, workspace } = item;
    setError("");
    try {
      if (choice.startsWith("answer:")) {
        const question = questionsOf(approval)[0]!;
        const label = quickAnswers(approval)![Number(choice.slice(7))]!;
        await request(
          workspace.kernel,
          `/chat/approvals/${approval.id}/answer`,
          {
            answers: { [question.id]: [label] },
          },
        );
      } else
        await request(
          workspace.kernel,
          `/chat/approvals/${approval.id}/decision`,
          choice === "deny"
            ? { decision: "deny" }
            : { decision: "allow", scope: choice },
        );
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  const open = (item: Waiting) =>
    void trayOpen(
      item.workspace.profile,
      `${item.workspace.page}${pageOf(item.approval)}`,
    );

  // The mark and Linux's menu say what waits.
  const report: TrayReport = {
    live: connection.tone === "connected",
    requests: waiting.map(({ workspace, approval, agent }) => {
      const shown =
        approval.kind === "permission" ? permissionShown(approval) : undefined;
      const what = shown?.command ?? shown?.files?.[0]?.path ?? shown?.text;
      return {
        profile: workspace.profile,
        id: approval.id,
        title:
          `${agent} ${shown?.wants ?? "asks"}${what ? `: ${what}` : ""}`.slice(
            0,
            80,
          ),
        choices: choicesOf(approval),
      };
    }),
    plans: plans.flatMap(({ subscription }) => {
      const main = headline(subscription);
      return main
        ? [
            `${providerNames[subscription.provider]} ${planTitle(subscription)} · ${limitName(main)} ${Math.round(main.percent)}%${main.resets_at ? ` · ${resetsIn(main.resets_at, now)}` : ""}`,
          ]
        : [];
    }),
  };
  const reported = JSON.stringify(report);
  useEffect(() => {
    void trayReport(report).catch(() => {});
    // The report's text decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reported]);

  // A request that comes while the panel is closed is also a notification, answered from it.
  // What already waits when a workspace is first heard is not news.
  const known = useRef(new Map<string, Set<string>>());
  useEffect(() => {
    for (const workspace of ordered) {
      const state = heard[workspace.key];
      if (!state || state.error) continue;
      const before = known.current.get(workspace.key);
      known.current.set(
        workspace.key,
        new Set(state.approvals.map((approval) => approval.id)),
      );
      if (!before || document.hasFocus()) continue;
      for (const item of waiting) {
        if (item.workspace !== workspace || before.has(item.approval.id))
          continue;
        const { approval } = item;
        const shown =
          approval.kind === "permission"
            ? permissionShown(approval)
            : undefined;
        const body =
          shown?.command ??
          shown?.files?.map((file) => file.path).join("\n") ??
          shown?.text ??
          (questionsOf(approval)[0]?.question || approval.summary);
        void trayNotify({
          profile: workspace.profile,
          id: approval.id,
          title: `${item.agent} ${shown?.wants ?? "asks"}`,
          subtitle: workspace.name,
          body,
          choices: approval.kind === "permission",
        }).catch(() => {});
      }
    }
    // What was heard decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heard]);

  // Answers chosen in Linux's menu or a notification, and requests opened from them.
  const latest = useRef(waiting);
  latest.current = waiting;
  const latestHeard = useRef(heard);
  latestHeard.current = heard;
  const latestInstances = useRef(instances);
  latestInstances.current = instances;
  const latestFound = useRef(found);
  latestFound.current = found;
  useEffect(() => {
    const find = ({ profile, id }: { profile: string; id: string }) =>
      latest.current.find(
        (w) => w.workspace.profile === profile && w.approval.id === id,
      );
    const stops = [
      onTray<{ profile: string; id: string; choice: string }>(
        "zerolux-tray-choose",
        (chosen) => {
          const item = find(chosen);
          if (item) void answer(item, chosen.choice);
        },
      ),
      onTray<{ profile: string; id: string }>(
        "zerolux-tray-request",
        (opened) => {
          const item = find(opened);
          if (item) open(item);
        },
      ),
      // The desktop can announce the opening after a control already has focus.
      onTray("zerolux-tray-shown", () => {
        setAttempts((all) => {
          const next = { ...all };
          for (const instance of latestInstances.current) {
            const discovered = latestFound.current[instance.profile];
            const failed =
              discovered?.error ||
              discovered?.targets.some(
                (target) => latestHeard.current[target.key]?.error,
              );
            if (failed)
              next[instance.profile] = (next[instance.profile] ?? 0) + 1;
          }
          return next;
        });
        const focused = document.activeElement;
        if (focused && focused !== document.body) return;
        const first =
          panel.current?.querySelector<HTMLElement>("[data-request]");
        (first ?? panel.current)?.focus();
      }),
    ];
    return () => stops.forEach((stop) => stop());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // As tall as what it shows: the desktop keeps it within the screen.
  useEffect(() => {
    const root = panel.current;
    const inner = content.current;
    if (!root || !inner) return;
    const observer = new ResizeObserver(() => {
      const chrome =
        root.offsetHeight - (inner.parentElement?.clientHeight ?? 0);
      void trayResize(Math.ceil(chrome + inner.scrollHeight)).catch(() => {});
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  function keys(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (!plainKey(event) || target.closest("input, textarea")) return;
    if (event.key === "Escape") return void trayHide();
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const cards = [
      ...event.currentTarget.querySelectorAll<HTMLElement>("[data-request]"),
    ];
    const at = cards.indexOf(target);
    if (at < 0 && target !== event.currentTarget) return;
    event.preventDefault();
    const next = at + (event.key === "ArrowDown" ? 1 : -1);
    cards[Math.max(0, next)]?.focus();
  }

  return (
    <div
      ref={panel}
      tabIndex={-1}
      onKeyDown={keys}
      className="flex h-screen flex-col overflow-hidden rounded-[14px] border bg-popover text-popover-foreground outline-none"
    >
      <header className="flex shrink-0 items-center gap-2 border-b py-2 pr-2 pl-2.5">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-[14px] font-medium hover:bg-accent aria-expanded:bg-accent"
              />
            }
          >
            <Mark
              className={cn(
                "size-4 shrink-0",
                connection.tone !== "connected" && "opacity-50",
              )}
            />
            <span className="truncate">{active?.name ?? "ZeroLux"}</span>
            <ChevronDownIcon
              aria-hidden
              className="size-3 shrink-0 text-faint"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {workspaces.map((workspace) => (
              <DropdownMenuItem
                key={workspace.key}
                onClick={() =>
                  void trayOpen(workspace.profile, `${workspace.page}/`)
                }
              >
                <span className="min-w-0 flex-1 truncate">
                  {workspace.name}
                </span>
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    connectionStatus(
                      heard[workspace.key]?.reach ?? "unknown",
                      heard[workspace.key]?.live === true,
                    ).tone === "connected"
                      ? "bg-success"
                      : "bg-faint",
                  )}
                  aria-label={
                    connectionStatus(
                      heard[workspace.key]?.reach ?? "unknown",
                      heard[workspace.key]?.live === true,
                    ).label
                  }
                />
                {workspace.active && <CheckIcon />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {/* The light alone while it answers; in words when it does not. */}
        <span
          role="status"
          aria-label={connection.label}
          title={connection.detail ?? connection.label}
          className="ml-auto flex items-center gap-2 text-[12.5px] text-muted-foreground"
        >
          {connection.tone !== "connected" && connection.label}
          <span
            aria-hidden
            className={cn(
              "size-2 rounded-full",
              connection.tone === "connected"
                ? "bg-success"
                : connection.tone === "attention"
                  ? "bg-destructive"
                  : "bg-faint",
            )}
          />
        </span>
        {active && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Open ZeroLux"
            title="Open ZeroLux"
            onClick={() => void trayOpen(active.profile)}
          >
            <SquareArrowOutUpRightIcon />
          </Button>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div ref={content} className="pb-1">
          {lost.map(({ workspace, label, session }) => (
            <p
              key={`signed-out:${workspace.key}:${label}`}
              className="mx-2 mb-1.5 flex items-center gap-2 rounded-[10px] border border-attention/40 py-1.5 pr-1.5 pl-3 text-[12.5px]"
            >
              <CircleAlertIcon
                aria-hidden
                className="size-3.5 shrink-0 text-attention"
              />
              <span className="min-w-0 flex-1 truncate">
                {label}
                {workspaces.length > 1 ? ` · ${workspace.name}` : ""}
              </span>
              {/* Its session opens in the app, with the sign-in begun. */}
              <Button
                size="sm"
                onClick={() =>
                  void trayOpen(
                    workspace.profile,
                    `${workspace.page}/console/${session}?sign-in`,
                  )
                }
              >
                Sign in
              </Button>
            </p>
          ))}
          {waiting.length > 0 ? (
            <section aria-label="For you" className="px-1.5 pt-1.5">
              <h2 className="px-2 pt-1 pb-0.5 text-[12.5px] text-faint">
                For you
              </h2>
              {waiting.map((item) => (
                <TrayRequest
                  key={`${item.workspace.key}:${item.approval.id}`}
                  waiting={item}
                  several={workspaces.length > 1}
                  answer={(choice) => void answer(item, choice)}
                  open={() => open(item)}
                />
              ))}
            </section>
          ) : (
            connection.tone === "connected" && (
              <p className="px-3.5 pt-3.5 pb-2 text-[13px] text-faint">
                Nothing waits for you.
              </p>
            )
          )}
          {error && (
            <p className="mx-3.5 mb-1.5 text-xs text-destructive">{error}</p>
          )}
          {/* A workspace that cannot be heard says why, in its own line. */}
          {ordered.map(
            (workspace) =>
              heard[workspace.key]?.error && (
                <p
                  key={workspace.key}
                  className="mx-3.5 mb-1.5 text-xs text-destructive"
                >
                  {workspace.name}: {heard[workspace.key]!.error}
                </p>
              ),
          )}
          {instances.map(
            (instance) =>
              found[instance.profile]?.error && (
                <p
                  key={instance.profile}
                  className="mx-3.5 mb-1.5 text-xs text-destructive"
                >
                  {instance.name}: {found[instance.profile]!.error}
                </p>
              ),
          )}
          {plans.length > 0 && (
            <section
              aria-label="Plans"
              className="mt-1.5 border-t px-1.5 py-1.5"
            >
              {plans.map(({ subscription, kernel, read }) => (
                <TrayPlan
                  key={subscription.id}
                  subscription={subscription}
                  kernel={kernel}
                  now={now}
                  read={read}
                />
              ))}
            </section>
          )}
          {active && (
            <TrayRows
              key={active.kernel}
              kernel={active.kernel}
              profile={active.profile}
            />
          )}
          <TrayUpdate />
        </div>
      </div>
      <footer className="flex shrink-0 items-center gap-0.5 border-t px-1.5 py-1.5">
        {active && (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void trayOpen(active.profile)}
            >
              Open ZeroLux
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => void trayNewWindow(active.profile)}
            >
              New window
            </Button>
          </>
        )}
      </footer>
      {instances.map((instance) => (
        <Discover
          key={instance.profile}
          instance={instance}
          attempt={attempts[instance.profile] ?? 0}
          found={(profile, targets, error) =>
            setFound((all) => ({ ...all, [profile]: { targets, error } }))
          }
        />
      ))}
      {workspaces.map((workspace) => (
        <Hear
          key={workspace.key}
          workspace={workspace}
          heard={(key, state) => setHeard((all) => ({ ...all, [key]: state }))}
        />
      ))}
    </div>
  );
}
