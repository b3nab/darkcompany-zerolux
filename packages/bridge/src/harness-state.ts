/**
 * What a session's harness holds besides its words, as its integration tells the kernel:
 * what fills its context, the servers, skills and agents it can call, the files and hooks
 * it was given, and the ways it works that it lets one change. Each harness says only what
 * it has.
 */
export interface HarnessState {
  version: string;
  context: { name: string; tokens: number; kind: "used" | "free" | "kept" }[];
  servers: HarnessServer[];
  skills: { name: string; about: string; on: boolean; fixed?: boolean }[];
  agents: { name: string; about: string }[];
  memory: { path: string; tokens?: number }[];
  hooks: { when: string; command: string }[];
  ways: HarnessWay[];
  next: string | null;
  folders?: string[];
  branches?: { at: number; now: number; of: number }[];
  aside?: boolean;
  /** `own`: a command of its person's own, in no turn. */
  beside?: { id: string; name: string; own?: boolean }[];
  exports?: boolean;
  shell?: boolean;
  later?: HarnessChange[];
}
export interface HarnessServer {
  name: string;
  status: "connected" | "needs-auth" | "failed" | "off" | "starting";
  tools: number;
  error?: string;
  can: ("switch" | "sign-in" | "again")[];
  url?: string;
}
export interface HarnessWay {
  key: string;
  label: string;
  about: string;
  value: string | boolean;
  options?: Record<string, string>;
  near?: boolean;
}
export type HarnessChange =
  | { server: string; to: "on" | "off" | "sign-in" | "again" }
  | { skill: string; on: boolean }
  | { way: string; value: string | boolean }
  | { folder: string }
  | { branch: { at: number; to: number } }
  | { aside: true }
  | { stop: string };

/**
 * What a person chose for a session, kept by the kernel with the session's settings and
 * given to its harness again each time it starts.
 */
export interface HarnessChoices {
  ways?: Record<string, string | boolean>;
  /** The servers turned off. */
  servers?: Record<string, false>;
  skills?: Record<string, boolean>;
  folders?: string[];
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** One change, as the kernel hands it over: anything else is refused whole. */
export function harnessChange(input: unknown): HarnessChange {
  const refused = new Error("Invalid harness change");
  if (!record(input) || Object.keys(input).length > 2) throw refused;
  const text = (value: unknown) => typeof value === "string" && value !== "";
  if (
    text(input.server) &&
    ["on", "off", "sign-in", "again"].includes(input.to as string)
  )
    return input as HarnessChange;
  if (text(input.skill) && typeof input.on === "boolean")
    return input as HarnessChange;
  if (
    text(input.way) &&
    (typeof input.value === "boolean" || text(input.value))
  )
    return input as HarnessChange;
  if (text(input.folder) && Object.keys(input).length === 1)
    return input as HarnessChange;
  if (text(input.stop) && Object.keys(input).length === 1)
    return input as HarnessChange;
  if (input.aside === true && Object.keys(input).length === 1)
    return input as HarnessChange;
  if (
    record(input.branch) &&
    Number.isSafeInteger(input.branch.at) &&
    Number.isSafeInteger(input.branch.to) &&
    Object.keys(input).length === 1
  )
    return input as HarnessChange;
  throw refused;
}

/** The choices the kernel kept, read leniently: what is not a choice is none. */
export function harnessChoices(input: unknown): HarnessChoices {
  if (!record(input)) return {};
  const choices: HarnessChoices = {};
  if (record(input.ways))
    choices.ways = Object.fromEntries(
      Object.entries(input.ways).filter(
        ([, value]) => typeof value === "boolean" || typeof value === "string",
      ),
    ) as Record<string, string | boolean>;
  if (record(input.servers))
    choices.servers = Object.fromEntries(
      Object.entries(input.servers).filter(([, value]) => value === false),
    ) as Record<string, false>;
  if (record(input.skills))
    choices.skills = Object.fromEntries(
      Object.entries(input.skills).filter(
        ([, value]) => typeof value === "boolean",
      ),
    ) as Record<string, boolean>;
  if (Array.isArray(input.folders))
    choices.folders = input.folders.filter(
      (folder): folder is string => typeof folder === "string" && folder !== "",
    );
  return choices;
}
