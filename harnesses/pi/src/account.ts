import {
  createAgentSessionServices,
  getAgentDir,
  ProjectTrustStore,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

/** What of pi's model runtime an account needs: its providers, their credentials, its sign-in. */
export type Accounts = Pick<
  ModelRuntime,
  | "listCredentials"
  | "getProvider"
  | "getAuth"
  | "isUsingSubscription"
  | "login"
>;

/** A provider pi has a credential for, as pi resolves it now. */
export interface ProviderAccount {
  provider: string;
  name: string;
  method: "oauth" | "api_key";
  /** `signed_out`: pi could not renew the sign-in; it has to be made again. */
  status: "ready" | "signed_out" | "missing";
  subscription: boolean;
}

/** One line a sign-in tells its person, with the kernel's names for pi's fields. */
export type LoginRecord =
  | { type: "step"; step: Record<string, unknown> }
  | { type: "prompt"; prompt: Record<string, unknown> }
  | { type: "done" }
  | { type: "failed"; error: string };

const WAIT = 20_000;

/**
 * Each stored credential, resolved the way a request would: an expired sign-in is renewed,
 * and one the provider no longer renews reads `signed_out`.
 */
export async function accountStatus(
  models: Accounts,
): Promise<ProviderAccount[]> {
  const accounts: ProviderAccount[] = [];
  for (const credential of await models.listCredentials()) {
    const provider = credential.providerId;
    let status: ProviderAccount["status"];
    try {
      status = (await models.getAuth(provider, {
        signal: AbortSignal.timeout(WAIT),
      }))
        ? "ready"
        : "missing";
    } catch {
      status = "signed_out";
    }
    accounts.push({
      provider,
      name: models.getProvider(provider)?.name ?? provider,
      method: credential.type,
      status,
      subscription: models.isUsingSubscription(provider),
    });
  }
  return accounts;
}

/**
 * pi's own sign-in for `provider`, told one record at a time. `answer` gives what the person
 * wrote when a prompt asks; `{ cancel: true }` ends it. pi keeps the credential itself.
 */
export async function signIn(
  models: Accounts,
  provider: string,
  say: (record: LoginRecord) => void,
  answer: () => Promise<{ value?: unknown; cancel?: boolean }>,
) {
  const known = models.getProvider(provider);
  if (!known) return say({ type: "failed", error: "pi has no such provider" });
  const stored = (await models.listCredentials()).find(
    (credential) => credential.providerId === provider,
  );
  const method = stored?.type ?? (known.auth.oauth ? "oauth" : "api_key");
  const stop = new AbortController();
  try {
    await models.login(provider, method, {
      signal: stop.signal,
      notify(event) {
        if (event.type === "device_code")
          say({
            type: "step",
            step: {
              type: "device_code",
              user_code: event.userCode,
              verification_uri: event.verificationUri,
              expires_in_seconds: event.expiresInSeconds,
            },
          });
        else say({ type: "step", step: { ...event } });
      },
      async prompt(prompt) {
        say({
          type: "prompt",
          prompt: {
            kind: prompt.type,
            message: prompt.message,
            ...("placeholder" in prompt && prompt.placeholder
              ? { placeholder: prompt.placeholder }
              : {}),
            ...(prompt.type === "select" ? { options: prompt.options } : {}),
          },
        });
        // Another way in resolved this step, as a browser returning by itself.
        const superseded = new Promise<never>((_, reject) =>
          prompt.signal?.addEventListener(
            "abort",
            () => reject(new Error("The step was resolved elsewhere")),
            { once: true },
          ),
        );
        const given = await Promise.race([answer(), superseded]);
        if (given.cancel) {
          stop.abort();
          throw new Error("Cancelled");
        }
        return String(given.value ?? "");
      },
    });
    say({ type: "done" });
  } catch (error) {
    say({
      type: "failed",
      // The first line only: a provider's whole answer does not belong in a status.
      error: stop.signal.aborted
        ? "Cancelled"
        : (error instanceof Error ? error.message : String(error)).split(
            "\n",
          )[0]!,
    });
  }
}

/** pi's model and auth services for `cwd`, without a session, history or model request. */
async function services(cwd: string) {
  const agentDir = getAgentDir();
  const settings = SettingsManager.create(cwd, agentDir, {
    projectTrusted: false,
  });
  const decision = new ProjectTrustStore(agentDir).get(cwd);
  const trusted = decision ?? settings.getDefaultProjectTrust() === "always";
  settings.setProjectTrusted(trusted);
  return createAgentSessionServices({
    cwd,
    agentDir,
    settingsManager: settings,
    modelRuntimeSignal: AbortSignal.timeout(WAIT),
    resourceLoaderOptions: {
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    },
    resourceLoaderReloadOptions: { resolveProjectTrust: async () => trusted },
  });
}

/** The lines written to this process, one JSON answer each. */
function answers() {
  const waiting: ((answer: { value?: unknown; cancel?: boolean }) => void)[] =
    [];
  const given: { value?: unknown; cancel?: boolean }[] = [];
  let buffer = "";
  const take = (answer: { value?: unknown; cancel?: boolean }) => {
    const next = waiting.shift();
    if (next) next(answer);
    else given.push(answer);
  };
  process.stdin.on("data", (bytes) => {
    buffer += bytes;
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      try {
        take(JSON.parse(line));
      } catch {
        // Not an answer.
      }
    }
  });
  // Whoever asked is gone: nothing more will be answered.
  process.stdin.on("end", () => take({ cancel: true }));
  return () =>
    new Promise<{ value?: unknown; cancel?: boolean }>((resolve) => {
      const ready = given.shift();
      if (ready) resolve(ready);
      else waiting.push(resolve);
    });
}

/**
 * What was asked of this process, done with `models`: how its credentials resolve, or a
 * sign-in to the provider named, told on stdout and answered on stdin.
 */
export async function serve(models: Accounts) {
  const say = (record: object) =>
    console.log(`ZEROLUX_PI_ACCOUNT=${JSON.stringify(record)}`);
  if (process.env.ZEROLUX_PI_ACCOUNT === "login")
    await signIn(
      models,
      process.env.ZEROLUX_PI_ACCOUNT_PROVIDER ?? "",
      say,
      answers(),
    );
  else say({ type: "status", accounts: await accountStatus(models) });
}

/** Loaded by the installed pi, which supplies its own SDK and provider registry. */
export default async function account() {
  let failed = false;
  try {
    const loaded = await services(process.cwd());
    try {
      await serve(loaded.modelRuntime);
    } finally {
      loaded.resourceLoader.getExtensions().runtime.invalidate();
    }
  } catch (error) {
    failed = true;
    console.log(
      `ZEROLUX_PI_ACCOUNT=${JSON.stringify({
        type: "failed",
        error: (error instanceof Error ? error.message : String(error)).split(
          "\n",
        )[0],
      })}`,
    );
  }
  // pi would go on to its own work: this was all that was asked of it.
  process.exit(failed ? 1 : 0);
}
