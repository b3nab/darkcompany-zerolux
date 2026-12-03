import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatSession } from "./chat";
import { errorMessage, harnessLabels, kernelUrl, request } from "./client";

// The accounts shown now, each read again when the kernel says one signed in or out.
const shown = new Set<() => void>();

/** The kernel says an account signed in or out, or notices may have been missed: read again. */
export const accountsNotice = () => shown.forEach((reload) => reload());

/**
 * One's harness accounts on a computer: the computer's own on one's own computer; on one open
 * to one, one's own, which the sessions one runs there use. What is connected, never secrets.
 */
export interface HostAccounts {
  claude: {
    /** A guest's `oauth_token` or `api_key`, else as Claude Code says (`claude.ai`…). */
    method: string | null;
    /** Claude Code can work: its sign-in is there. */
    signed_in: boolean;
    email: string | null;
    /** Its plan, as Claude Code names it (`max`). */
    plan: string | null;
    /** The plan as Claude shows it, once its use was read ("Ultra"). */
    plan_name?: string | null;
    /** A sign-in started from ZeroLux waits for the person. */
    signing_in: boolean;
    /** Why Claude Code could not say. */
    error: string | null;
  };
  codex: {
    signed_in: boolean;
    method: "chatgpt" | "api_key" | null;
    email: string | null;
    plan: string | null;
    /** The plan as ChatGPT shows it ("Pro 100"). */
    plan_name?: string | null;
    /** Why Codex could not say. */
    error: string | null;
  };
  /** The providers pi has a key for, and each of its providers as it stands. */
  pi: { providers: string[]; accounts?: PiAccount[] };
}

/** One of pi's providers on the computer. */
export interface PiAccount {
  provider: string;
  /** The provider as people know it: "Anthropic". */
  name: string;
  method: "oauth" | "api_key";
  /** `signed_out`: its sign-in ended and is to be made again. `missing`: never connected. */
  status: "ready" | "signed_out" | "missing";
  /** Connected with a subscription, not a key. */
  subscription: boolean;
}

/** What a sign-in showed so far, as its harness gives it. */
export type LoginStep =
  | { type: "auth_url"; url: string; instructions?: string }
  | {
      type: "device_code";
      user_code: string;
      verification_uri: string;
      expires_in_seconds?: number;
    }
  | { type: "info" | "progress"; message: string };

/** What a sign-in asks of the person now. */
export interface LoginPrompt {
  kind: "text" | "secret" | "select" | "manual_code";
  message: string;
  placeholder?: string;
  options?: { id: string; label: string; description?: string }[];
}

/** A sign-in started from ZeroLux, as it goes. */
export interface Login {
  provider: string;
  state: "waiting" | "done" | "failed";
  error?: string;
  steps: LoginStep[];
  prompt: LoginPrompt | null;
}

/** What a sign-in is for: one of pi's providers, or Claude Code's or Codex's own account. */
export type LoginTarget =
  | { harness: "pi"; provider: string }
  | { harness: "claude-code" }
  | { harness: "codex" };

/** Signing in to ChatGPT on another device: open the address there and enter the code. */
export interface DeviceCode {
  verification_url: string;
  user_code: string;
}

/** pi's providers people connect most; any other name works too. */
export const piProviders = ["anthropic", "openai", "google", "openrouter"];

/** Whether a harness has an account of one's own on the computer, to start a session with. */
export function accountReady(
  accounts: HostAccounts | undefined,
  harness: "claude-code" | "codex" | "pi",
) {
  if (!accounts) return false;
  return harness === "claude-code"
    ? accounts.claude.signed_in || accounts.claude.method !== null
    : harness === "codex"
      ? accounts.codex.signed_in
      : accounts.pi.providers.length > 0;
}

const base = (hostId: string) =>
  `/hosts/${encodeURIComponent(hostId)}/accounts`;

/**
 * One's accounts on the computer the kernel runs on, one's own or one open to one, and the ways
 * to connect them. Each change reads them again, and so does the kernel's word that one signed
 * in or out.
 */
export function useHostAccounts(
  hostId: string | undefined,
  kernel = kernelUrl(),
) {
  const [read, setRead] = useState<{
    host: string;
    accounts?: HostAccounts;
    error?: string;
  }>();
  const host = `${kernel}\n${hostId}`;
  const reload = useCallback(
    async () =>
      hostId === undefined
        ? undefined
        : request<{ accounts: HostAccounts }>(kernel, base(hostId)).then(
            ({ accounts }) => setRead({ host, accounts }),
            (error: unknown) =>
              setRead((was) => ({
                ...(was?.host === host ? was : { host }),
                error: errorMessage(error),
              })),
          ),
    [kernel, hostId, host],
  );
  useEffect(() => {
    const again = () => void reload();
    again();
    shown.add(again);
    return () => void shown.delete(again);
  }, [reload]);
  const current = read?.host === host ? read : undefined;
  const andReload = <T>(work: Promise<T>) =>
    work.then(async (value) => {
      await reload();
      return value;
    });
  return {
    accounts: current?.accounts,
    error: current?.error ?? "",
    reload,
    /** Claude Code with a token from `claude setup-token`, or an API key; nothing removes it. */
    setClaude: (secret: { oauth_token: string } | { api_key: string } | null) =>
      andReload(
        request(
          kernel,
          `${base(hostId!)}/claude-code`,
          secret ?? {},
          undefined,
          "PUT",
        ),
      ),
    /**
     * Claude Code's own sign-in: the address to sign in at. With `browser` the computer's
     * browser opens it too and returns to Claude Code by itself; anywhere else the browser
     * shows a code for `claudeLoginCode`.
     */
    claudeLogin: (browser: boolean) =>
      andReload(
        request<{ url: string }>(kernel, `${base(hostId!)}/claude-code/login`, {
          browser,
        }),
      ),
    /** The code the browser showed, for the sign-in waiting. */
    claudeLoginCode: (code: string) =>
      request(kernel, `${base(hostId!)}/claude-code/login/code`, { code }),
    /** Codex with an API key. */
    codexKey: (api_key: string) =>
      andReload(request(kernel, `${base(hostId!)}/codex`, { api_key })),
    /** Codex with ChatGPT: the code to enter on another device; Codex then finishes alone. */
    codexDeviceCode: () =>
      request<DeviceCode>(kernel, `${base(hostId!)}/codex`, {
        device_code: true,
      }),
    codexSignOut: () =>
      andReload(
        request(
          kernel,
          `${base(hostId!)}/codex`,
          undefined,
          undefined,
          "DELETE",
        ),
      ),
    /** pi's key for a provider; an empty key removes it. */
    setPi: (provider: string, api_key: string) =>
      andReload(
        request(
          kernel,
          `${base(hostId!)}/pi`,
          { provider, api_key },
          undefined,
          "PUT",
        ),
      ),
  };
}

/** A sign-in to one of pi's providers on a computer, as the kernel tells it. */
export function piLogin(
  hostId: string,
  provider: string,
  kernel = kernelUrl(),
) {
  const path = `${base(hostId)}/pi/${encodeURIComponent(provider)}/login`;
  const told = (work: Promise<{ login: Login | null }>) =>
    work.then((answer) => answer.login);
  return {
    /** The one waiting or just ended, if any. */
    read: () => told(request(kernel, path)),
    start: () => told(request(kernel, path, {})),
    /** What the person answers to its prompt. */
    answer: (value: string) =>
      told(request(kernel, `${path}/answer`, { value })),
    cancel: () => told(request(kernel, path, undefined, undefined, "DELETE")),
  };
}

/**
 * A sign-in on a computer, followed from here in one shape whatever the harness. pi's is the
 * kernel's to tell: read at once, and again at its every change. Claude Code's page and code,
 * and Codex's code for another device, are given the same shape, and end when their account
 * reads signed in.
 */
export function useLogin(
  hostId: string | undefined,
  target: LoginTarget,
  kernel = kernelUrl(),
) {
  const { harness } = target;
  const provider = harness === "pi" ? target.provider : undefined;
  const account = useHostAccounts(
    harness === "pi" ? undefined : hostId,
    kernel,
  );
  const pi = useMemo(
    () =>
      hostId === undefined || provider === undefined
        ? undefined
        : piLogin(hostId, provider, kernel),
    [hostId, provider, kernel],
  );
  // `undefined`: pi's is still to be read.
  const [login, setLogin] = useState<Login | null | undefined>(
    pi ? undefined : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Each call's turn: an answer shows only if no later call began, whatever order they arrive.
  const turn = useRef(0);
  useEffect(() => {
    setLogin(pi ? undefined : null);
    setError("");
    if (!pi) return;
    const read = () => {
      const mine = ++turn.current;
      void pi.read().then(
        (login) => mine === turn.current && setLogin(login),
        // A kernel without sign-ins of pi's: none waits, and starting one says why.
        () => mine === turn.current && setLogin((was) => was ?? null),
      );
    };
    read();
    shown.add(read);
    return () => {
      turn.current++;
      shown.delete(read);
    };
  }, [pi, harness]);

  const signedIn =
    harness === "claude-code"
      ? account.accounts?.claude.signed_in
      : harness === "codex" && account.accounts?.codex.signed_in;
  const waiting = login?.state === "waiting";
  // Codex finishes by itself once its code is entered elsewhere, and no one says so.
  const { reload } = account;
  useEffect(() => {
    if (harness !== "codex" || !waiting || signedIn) return;
    const timer = setInterval(() => void reload(), 5000);
    return () => clearInterval(timer);
  }, [harness, waiting, signedIn, reload]);

  // Their end reads again every place that shows the accounts.
  useEffect(() => {
    if (waiting && signedIn) accountsNotice();
  }, [waiting, signedIn]);

  const follow = (work: () => Promise<Login | null>) => {
    const mine = ++turn.current;
    setBusy(true);
    setError("");
    return work()
      .then(
        (login) => mine === turn.current && setLogin(login),
        (e: unknown) => {
          setLogin((was) => was ?? null);
          setError(errorMessage(e));
        },
      )
      .finally(() => setBusy(false));
  };
  const own = (step: LoginStep, prompt: LoginPrompt | null = null): Login => ({
    provider: harness,
    state: "waiting",
    steps: [step],
    prompt,
  });
  return {
    login:
      login && waiting && signedIn
        ? { ...login, state: "done" as const, prompt: null }
        : (login ?? undefined),
    /** Whether a sign-in already waits is known: pi's is read first. */
    ready: login !== undefined,
    busy,
    error,
    /**
     * A new sign-in, in place of any before. `browser`: Claude Code opens its page on its own
     * computer, which returns to it alone.
     */
    start: (options?: { browser?: boolean }) => {
      setLogin(null);
      return follow(async () =>
        pi
          ? pi.start()
          : harness === "claude-code"
            ? own(
                {
                  type: "auth_url",
                  ...(await account.claudeLogin(options?.browser ?? false)),
                },
                { kind: "manual_code", message: "Code" },
              )
            : account.codexDeviceCode().then((code) =>
                own({
                  type: "device_code",
                  user_code: code.user_code,
                  verification_uri: code.verification_url,
                }),
              ),
      );
    },
    /** What the person answers to the prompt: for Claude Code, the code its page showed. */
    answer: (value: string) =>
      follow(async () => {
        if (pi) return pi.answer(value);
        await account.claudeLoginCode(value);
        return login
          ? {
              ...login,
              steps: [
                ...login.steps.filter((step) => step.type !== "progress"),
                { type: "progress", message: "Checking the code…" },
              ],
            }
          : null;
      }),
    cancel: () => follow(async () => (pi ? pi.cancel() : null)),
  };
}

/** The sign-in a session's last turn failed for, while its account still reads gone. */
export function signedOut(
  session: Pick<ChatSession, "harness" | "last_error" | "last_error_provider">,
  accounts: HostAccounts | undefined,
): { target: LoginTarget; name: string; label: string } | undefined {
  if (session.last_error !== "signed_out" || !accounts) return undefined;
  const { harness } = session;
  if (harness === "pi") {
    const account = accounts.pi.accounts?.find(
      (account) =>
        account.status === "signed_out" &&
        (!session.last_error_provider ||
          account.provider === session.last_error_provider),
    );
    return (
      account && {
        target: { harness, provider: account.provider },
        name: account.name,
        label: `pi is signed out of ${account.name}`,
      }
    );
  }
  const account = harness === "codex" ? accounts.codex : accounts.claude;
  if (account.signed_in) return undefined;
  const name = harnessLabels[harness];
  return { target: { harness }, name, label: `${name} is signed out` };
}

/**
 * `signedOut` for a session on a computer, read here. A sign-in made anywhere else, in
 * Accounts, the tray or a terminal, shows by reading again.
 */
export function useSignedOut(
  session: Pick<ChatSession, "harness" | "last_error" | "last_error_provider">,
  hostId: string | undefined,
  kernel = kernelUrl(),
) {
  const { accounts, reload } = useHostAccounts(
    session.last_error === "signed_out" ? hostId : undefined,
    kernel,
  );
  const gone = signedOut(session, accounts);
  const waits = !!gone;
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(() => void reload(), 5000);
    return () => clearInterval(timer);
  }, [waits, reload]);
  return gone;
}
