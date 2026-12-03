import { useState } from "react";
import { piProviders, planTitle, useHostAccounts } from "@zerolux/chat";
import type {
  Host,
  HostAccounts as Accounts,
  Perform,
  PiAccount,
} from "@zerolux/chat";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { SignIn } from "./SignIn";

/** How Claude Code signs in: a token or key given here, else its own sign-in and plan. */
function claudeStatus(claude: Accounts["claude"]) {
  if (claude.method === "api_key") return "API key";
  if (claude.method === "oauth_token") return "Subscription token";
  if (claude.signed_in)
    return ["Claude", claude.email, planTitle(claude)]
      .filter(Boolean)
      .join(" · ");
  return claude.error ? "Unknown" : "Signed out";
}

/** pi's providers as they stand; from a kernel that only names those with a key, those. */
const piAccounts = (pi: Accounts["pi"]): PiAccount[] =>
  pi.accounts ??
  pi.providers.map((provider) => ({
    provider,
    name: provider,
    method: "api_key",
    status: "ready",
    subscription: false,
  }));

const piStatus = (account: PiAccount) =>
  account.status === "signed_out"
    ? "Signed out"
    : account.status === "missing"
      ? "Not connected"
      : account.method === "api_key"
        ? "API key"
        : "Signed in";

/** A secret as it is typed: hidden, never filled in or kept by the browser. */
function Secret({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
}) {
  return (
    <Input
      type="password"
      autoComplete="off"
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(event) => set(event.target.value)}
      className="h-8 min-w-0 flex-1 font-mono text-[12.5px]"
    />
  );
}

/** One harness's account: whether it is connected, and how it connects. */
function Account({
  name,
  status,
  children,
}: {
  name: string;
  status: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <p className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{name}</span>
        <span className="truncate text-xs text-muted-foreground">{status}</span>
      </p>
      {children}
    </div>
  );
}

/**
 * One's harness accounts on the kernel's computer. On one's own, the computer's: whether each
 * is signed in, and the sign-in of Claude Code, of Codex and of each of pi's providers. On one
 * open to one, one's own, which the sessions one starts there use, never its person's. Secrets
 * go to the kernel and never come back.
 */
export function HostAccounts({
  host,
  own = false,
  busy,
  perform,
}: {
  host: Host;
  /** The computer is one's own: its accounts are the computer's. */
  own?: boolean;
  busy: boolean;
  perform: Perform;
}) {
  const account = useHostAccounts(host.id);
  const { accounts, error, setClaude, codexKey, codexSignOut, setPi } = account;
  const [claude, setClaudeSecret] = useState({
    kind: "api_key" as "api_key" | "oauth_token",
    value: "",
  });
  const [codex, setCodex] = useState("");
  const [pi, setPiKey] = useState({ provider: piProviders[0]!, key: "" });
  if (!accounts)
    return error ? <p className="text-xs text-destructive">{error}</p> : null;
  const pis = piAccounts(accounts.pi);
  return (
    <section
      aria-label={own ? "Accounts" : "Your accounts here"}
      className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3"
    >
      <h3 className="text-sm font-medium">
        {own ? "Accounts" : "Your accounts here"}
      </h3>
      <Account name="Claude Code" status={claudeStatus(accounts.claude)}>
        {accounts.claude.error && (
          <p className="text-xs text-attention">{accounts.claude.error}</p>
        )}
        {!accounts.claude.signed_in && (
          <div className="self-start">
            <SignIn
              hostId={host.id}
              target={{ harness: "claude-code" }}
              name="Claude Code"
              disabled={busy}
            />
          </div>
        )}
        {!own && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const value = claude.value.trim();
              if (value)
                void perform(async () => {
                  await setClaude(
                    claude.kind === "api_key"
                      ? { api_key: value }
                      : { oauth_token: value },
                  );
                  setClaudeSecret({ ...claude, value: "" });
                });
            }}
          >
            <NativeSelect
              size="sm"
              aria-label="Credential"
              value={claude.kind}
              onChange={(event) =>
                setClaudeSecret({
                  kind: event.target.value as "api_key" | "oauth_token",
                  value: "",
                })
              }
            >
              <NativeSelectOption value="api_key">API key</NativeSelectOption>
              <NativeSelectOption value="oauth_token">
                Subscription token
              </NativeSelectOption>
            </NativeSelect>
            <Secret
              label={
                claude.kind === "api_key"
                  ? "Anthropic API key"
                  : "Subscription token"
              }
              value={claude.value}
              set={(value) => setClaudeSecret({ ...claude, value })}
            />
            <Button
              type="submit"
              size="sm"
              disabled={busy || !claude.value.trim()}
            >
              Connect
            </Button>
            {accounts.claude.method && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void perform(async () => void (await setClaude(null)))
                }
              >
                Remove
              </Button>
            )}
          </form>
        )}
      </Account>
      <Account
        name="Codex"
        status={
          accounts.codex.signed_in
            ? accounts.codex.method === "chatgpt"
              ? ["ChatGPT", accounts.codex.email, planTitle(accounts.codex)]
                  .filter(Boolean)
                  .join(" · ")
              : "API key"
            : "Not connected"
        }
      >
        {accounts.codex.error && (
          <p className="text-xs text-attention">{accounts.codex.error}</p>
        )}
        {accounts.codex.signed_in ? (
          <Button
            size="sm"
            variant="ghost"
            className="self-start"
            disabled={busy}
            onClick={() =>
              void perform(async () => void (await codexSignOut()))
            }
          >
            Sign out
          </Button>
        ) : (
          <>
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const key = codex.trim();
                if (key)
                  void perform(async () => {
                    await codexKey(key);
                    setCodex("");
                  });
              }}
            >
              <Secret label="OpenAI API key" value={codex} set={setCodex} />
              <Button type="submit" size="sm" disabled={busy || !codex.trim()}>
                Connect
              </Button>
            </form>
            <div className="self-start">
              <SignIn
                hostId={host.id}
                target={{ harness: "codex" }}
                name="ChatGPT"
                label="Sign in with ChatGPT"
                variant="outline"
                disabled={busy}
              />
            </div>
          </>
        )}
      </Account>
      <Account
        name="pi"
        status={
          pis
            .filter((one) => one.status === "ready")
            .map((one) => one.name)
            .join(", ") || "No provider"
        }
      >
        {pis.map((one) => (
          <p key={one.provider} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{one.name}</span>
            <span
              className={cn(
                "shrink-0 text-xs",
                one.status === "signed_out"
                  ? "text-attention"
                  : "text-muted-foreground",
              )}
            >
              {piStatus(one)}
            </span>
            {one.method === "oauth" && one.status !== "ready" && (
              <SignIn
                hostId={host.id}
                target={{ harness: "pi", provider: one.provider }}
                name={one.name}
                disabled={busy}
              />
            )}
            {!own && one.method === "api_key" && one.status === "ready" && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void perform(async () => void (await setPi(one.provider, "")))
                }
              >
                Remove
              </Button>
            )}
          </p>
        ))}
        {!own && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const key = pi.key.trim();
              if (key)
                void perform(async () => {
                  await setPi(pi.provider, key);
                  setPiKey({ ...pi, key: "" });
                });
            }}
          >
            <NativeSelect
              size="sm"
              aria-label="Provider"
              value={pi.provider}
              onChange={(event) =>
                setPiKey({ ...pi, provider: event.target.value })
              }
            >
              {piProviders.map((provider) => (
                <NativeSelectOption key={provider} value={provider}>
                  {provider}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Secret
              label="Provider API key"
              value={pi.key}
              set={(key) => setPiKey({ ...pi, key })}
            />
            <Button type="submit" size="sm" disabled={busy || !pi.key.trim()}>
              Connect
            </Button>
          </form>
        )}
      </Account>
    </section>
  );
}
