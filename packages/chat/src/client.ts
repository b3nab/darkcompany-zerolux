import type { CreationDate } from "./dates";
import { clearCredential, requestCredential } from "./credentials";

/** The kernel's HTTP API, for every client: the web app, the desktop and the mobile app. */
export type Harness = "pi" | "claude-code" | "codex";
export const harnessLabels: Record<Harness, string> = {
  pi: "pi",
  "claude-code": "Claude Code",
  codex: "Codex",
};
/** Claude Code's permission modes, by their names. */
export const claudeModes = {
  default: "Default",
  acceptEdits: "Accept edits",
  plan: "Plan",
  auto: "Auto",
  dontAsk: "Deny instead of asking",
  bypassPermissions: "Bypass permissions",
} as const;
export type ClaudeMode = keyof typeof claudeModes;
/** Codex's approval policies and sandboxes, by their names; unset, Codex uses its own configuration. */
export const codexApprovalPolicies = {
  untrusted: "Untrusted",
  "on-request": "On request",
  never: "Never",
} as const;
export type CodexApprovalPolicy = keyof typeof codexApprovalPolicies;
export const codexSandboxes = {
  "read-only": "Read only",
  "workspace-write": "Workspace write",
  "danger-full-access": "Full access",
} as const;
export type CodexSandbox = keyof typeof codexSandboxes;
export interface Actor extends CreationDate {
  id: string;
  name: string;
  kind: "human" | "agent";
  owner_id: string | null;
  /** For a person who joined by invitation, who invited them; null for the workspace's owner. */
  invited_by: string | null;
  harness: Harness | null;
  /** An agent's folder, where the words written to it go to work; null: the workspace's. */
  folder?: string | null;
  /**
   * An agent's main session, where its chats and the words written to it go; null: its chats
   * stay in the sessions they are in, and the words go on in the one that worked last.
   */
  main_session_id?: string | null;
  model: string | null;
  effort: string | null;
  permission_mode: string | null;
  approval_policy: string | null;
  sandbox: string | null;
  archived: boolean;
}

let base = "";
type KernelFetch = (url: string, init?: RequestInit) => Promise<Response>;
let transport: KernelFetch | undefined;
/** Native apps supply their standards-compliant fetch (including redirect and cookie controls). */
export function setKernelFetch(fetcher?: KernelFetch) {
  transport = fetcher;
}
export const fetchKernel: KernelFetch = (url, init) =>
  (transport ?? globalThis.fetch)(url, init);
/**
 * Where the kernel is. The web app talks to the origin it was loaded from; an app sets
 * the kernel's address (e.g. `http://192.0.2.10:4310`) before anything else. A chat
 * keeps the address it was mounted with: mount it again for another kernel.
 */
export function setKernelUrl(url: string) {
  base = url.replace(/\/+$/, "");
}
export const kernelUrl = () => base;

/** The kernel gave no answer at all: it is restarting, or out of reach. */
export class Unreachable extends Error {
  constructor() {
    super("The kernel did not answer.");
    this.name = "Unreachable";
  }
}

/** An unsuccessful HTTP response, with an optional machine-readable reason. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}
/**
 * What went wrong, in the words of what failed. Not everything thrown is an `Error`: a native
 * module or a media device rejects with a plain object that says it in `message`, or only
 * names it.
 */
export const errorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    const { message, name } = error as { message?: unknown; name?: unknown };
    if (typeof message === "string" && message) return message;
    if (typeof name === "string" && name) return name;
  }
  return String(error);
};

/** A call to the current kernel. */
export const api = <T>(path: string, body?: unknown, signal?: AbortSignal) =>
  request<T>(base, path, body, signal);

/** A call to one given kernel, whatever the current one is: GET without a body, else POST
 * unless `method` says otherwise. */
export async function request<T>(
  kernel: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  method?: "PUT" | "PATCH" | "DELETE",
): Promise<T> {
  const response = await send(kernel, path, body, signal, method);
  return response.json() as Promise<T>;
}

/** A file the kernel gives, by GET, with the name it gives it. */
export async function requestFile(
  kernel: string,
  path: string,
  signal?: AbortSignal,
) {
  const response = await send(kernel, path, undefined, signal);
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const name =
    /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1] ??
    /filename="?([^";]+)"?/i.exec(disposition)?.[1];
  return {
    blob: await response.blob(),
    name: name ? decodeURIComponent(name) : undefined,
  };
}

/** The kernel's answer to a call, once it is known to be no refusal. */
async function send(
  kernel: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  method?: "PUT" | "PATCH" | "DELETE",
) {
  // A file goes as it is, with its own type; anything else as JSON.
  const file = body instanceof Blob;
  const health = path === "/health";
  const credential = health ? undefined : requestCredential(kernel);
  const response = await fetchKernel(
    `${kernel.replace(/\/+$/, "")}/api${path}`,
    {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        ...(body === undefined
          ? {}
          : {
              "Content-Type": file
                ? body.type || "application/octet-stream"
                : "application/json",
            }),
        ...(credential?.token
          ? { Authorization: `Bearer ${credential.token}` }
          : {}),
      },
      // After losing a native token, an explicit address must not fall back to cookies.
      credentials:
        health || (credential ? credential.native : Boolean(kernel))
          ? "omit"
          : "same-origin",
      redirect: "error",
      cache: "no-store",
      body: body === undefined ? undefined : file ? body : JSON.stringify(body),
      signal,
    },
  ).catch((error: unknown) => {
    // A call its caller gave up is theirs to tell; any other failure to get an answer reads
    // the same in every browser and app.
    if (
      signal?.aborted ||
      (error instanceof Error && error.name === "AbortError")
    )
      throw error;
    throw new Unreachable();
  });
  if (!response.ok) {
    if (response.status === 401 && credential)
      clearCredential(kernel, credential);
    const text = await response.text();
    let message = text || `Request failed (${response.status})`;
    let code: string | undefined;
    try {
      const failure = JSON.parse(text) as { error?: string; code?: unknown };
      message = failure.error ?? message;
      if (typeof failure.code === "string") code = failure.code;
    } catch {
      /* Plain framework error. */
    }
    throw new ApiError(message, response.status, code);
  }
  return response;
}
