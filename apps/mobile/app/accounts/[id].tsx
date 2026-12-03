import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import {
  errorMessage,
  piProviders,
  planTitle,
  useHostAccounts,
} from "@zerolux/chat";
import type { HostAccounts, LoginTarget, PiAccount } from "@zerolux/chat";
import { Screen } from "@/components/screen";
import { SecretField } from "@/components/secret-field";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../../src/kernel";
import { useMe } from "../../src/me";

/**
 * One's harness accounts on the kernel's computer. On one's own, the computer's: whether each
 * is signed in, and each one's sign-in, made on its sheet. On one open to one, one's own, which
 * the sessions one starts there use, never the computer's. Secrets go in once and never come
 * back.
 */
export default function AccountsPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { url, hosts } = useSession();
  const { me } = useMe();
  const router = useRouter();
  const host = hosts.hosts?.find((h) => h.id === id);
  const own = !!host && host.person_id === me?.id;
  const accounts = useHostAccounts(id, url);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const a = accounts.accounts;
  const signIn = (target: LoginTarget, name: string) =>
    router.push({
      pathname: "/sign-in",
      params: { host: id, ...target, name },
    });
  return (
    <Screen
      back
      title={own ? "Accounts" : "Your accounts here"}
      subtitle={host?.name}
    >
      <ScrollView
        contentContainerClassName="gap-6 px-5 py-5"
        keyboardShouldPersistTaps="handled"
      >
        {error || accounts.error ? (
          <Text className="text-sm text-destructive">
            {error || accounts.error}
          </Text>
        ) : null}
        {a ? (
          <>
            <Claude
              claude={a.claude}
              own={own}
              busy={busy}
              save={(secret) => act(() => accounts.setClaude(secret))}
              signIn={() => signIn({ harness: "claude-code" }, "Claude Code")}
            />
            <Codex
              codex={a.codex}
              busy={busy}
              key_={(key) => act(() => accounts.codexKey(key))}
              signIn={() => signIn({ harness: "codex" }, "ChatGPT")}
              signOut={() => act(() => accounts.codexSignOut())}
            />
            <Pi
              pi={a.pi}
              own={own}
              busy={busy}
              save={(provider, key) => act(() => accounts.setPi(provider, key))}
              signIn={(account) =>
                signIn(
                  { harness: "pi", provider: account.provider },
                  account.name,
                )
              }
            />
          </>
        ) : !accounts.error ? (
          <Text className="text-sm text-faint">Reading your accounts…</Text>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

/** A harness's card: its name, whether it is connected, and the ways to connect it. */
function Card({
  title,
  status,
  ready,
  children,
}: {
  title: string;
  status: string;
  ready: boolean;
  children: ReactNode;
}) {
  return (
    <View className="gap-3 rounded-md border border-border bg-card px-4 py-3.5">
      <View className="flex-row items-center gap-2">
        <View
          className={cn(
            "size-2 rounded-full",
            ready ? "bg-success" : "bg-faint",
          )}
        />
        <Text className="flex-1 text-base font-medium">{title}</Text>
      </View>
      <Text className="text-[13px] text-muted-foreground">{status}</Text>
      {children}
    </View>
  );
}

function Claude({
  claude,
  own,
  busy,
  save,
  signIn,
}: {
  claude: HostAccounts["claude"];
  own: boolean;
  busy: boolean;
  save: (
    secret: { oauth_token: string } | { api_key: string } | null,
  ) => Promise<boolean>;
  signIn: () => void;
}) {
  const [kind, setKind] = useState<"api_key" | "oauth_token">("api_key");
  const method = claude.method;
  return (
    <Card
      title="Claude Code"
      ready={claude.signed_in || method !== null}
      status={
        method === "api_key"
          ? "Connected with your API key"
          : method === "oauth_token"
            ? "Connected with your subscription token"
            : claude.signed_in
              ? ["Signed in", claude.email, planTitle(claude)]
                  .filter(Boolean)
                  .join(" · ")
              : (claude.error ?? "Signed out")
      }
    >
      {claude.signed_in ? null : (
        <Button size="sm" className="self-start" onPress={signIn}>
          <Text>Sign in</Text>
        </Button>
      )}
      {own ? null : (
        <>
          <Segmented<"api_key" | "oauth_token">
            options={[
              ["api_key", "API key"],
              ["oauth_token", "Subscription token"],
            ]}
            value={kind}
            choose={setKind}
          />
          <SecretField
            placeholder={
              kind === "api_key" ? "sk-ant-…" : "From claude setup-token"
            }
            busy={busy}
            save={(value) =>
              save(
                kind === "api_key"
                  ? { api_key: value }
                  : { oauth_token: value },
              )
            }
          />
          {method === "api_key" || method === "oauth_token" ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void save(null)}
              className="self-start"
            >
              <Text className="text-[13px] font-medium text-destructive">
                Remove
              </Text>
            </Pressable>
          ) : null}
        </>
      )}
    </Card>
  );
}

function Codex({
  codex,
  busy,
  key_,
  signIn,
  signOut,
}: {
  codex: HostAccounts["codex"];
  busy: boolean;
  key_: (key: string) => Promise<boolean>;
  signIn: () => void;
  signOut: () => Promise<boolean>;
}) {
  return (
    <Card
      title="Codex"
      ready={codex.signed_in}
      status={
        codex.error
          ? codex.error
          : codex.signed_in
            ? [
                codex.method === "chatgpt"
                  ? "Signed in with ChatGPT"
                  : "Connected with your API key",
                codex.email,
                planTitle(codex),
              ]
                .filter(Boolean)
                .join(" · ")
            : "Not connected"
      }
    >
      {codex.signed_in ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => void signOut()}
          className="self-start"
        >
          <Text className="text-[13px] font-medium text-destructive">
            Sign out
          </Text>
        </Pressable>
      ) : (
        <>
          <Button variant="outline" onPress={signIn}>
            <Text>Sign in with ChatGPT</Text>
          </Button>
          <SecretField placeholder="sk-…" busy={busy} save={key_} />
        </>
      )}
    </Card>
  );
}

/** How one of pi's providers stands, in a word. */
const piStanding = (account: PiAccount) =>
  account.status === "signed_out"
    ? "Signed out"
    : account.status === "missing"
      ? "Not connected"
      : account.subscription
        ? "Subscription"
        : account.method === "oauth"
          ? "Signed in"
          : "API key";

function Pi({
  pi,
  own,
  busy,
  save,
  signIn,
}: {
  pi: HostAccounts["pi"];
  /** The computer's own pi: its keys are kept there, not given here. */
  own: boolean;
  busy: boolean;
  save: (provider: string, key: string) => Promise<boolean>;
  signIn: (account: PiAccount) => void;
}) {
  const [provider, setProvider] = useState(piProviders[0]!);
  // A kernel that says only which providers have a key: each one as connected with it.
  const accounts =
    pi.accounts ??
    pi.providers.map((name): PiAccount => ({
      provider: name,
      name,
      method: "api_key",
      status: "ready",
      subscription: false,
    }));
  const ready = accounts.some((account) => account.status === "ready");
  return (
    <Card
      title="pi"
      ready={ready}
      status={
        ready
          ? "Connected"
          : accounts.some((account) => account.status === "signed_out")
            ? "Signed out"
            : "Not connected"
      }
    >
      {accounts.map((account) => (
        <View key={account.provider} className="flex-row items-center gap-3">
          <View className="min-w-0 flex-1">
            <Text className="text-[14px]" numberOfLines={1}>
              {account.name}
            </Text>
            <Text
              className={cn(
                "text-xs",
                account.status === "signed_out"
                  ? "text-attention"
                  : "text-muted-foreground",
              )}
            >
              {piStanding(account)}
            </Text>
          </View>
          {account.status !== "ready" ? (
            <Button size="sm" onPress={() => signIn(account)}>
              <Text>Sign in</Text>
            </Button>
          ) : own ? null : (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void save(account.provider, "")}
            >
              <Text className="text-[13px] font-medium text-destructive">
                Remove
              </Text>
            </Pressable>
          )}
        </View>
      ))}
      {own ? null : (
        <>
          <View className="flex-row flex-wrap gap-1.5">
            {piProviders.map((name) => (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityState={{ selected: provider === name }}
                onPress={() => setProvider(name)}
                className={cn(
                  "rounded-full border px-2.5 py-1",
                  provider === name
                    ? "border-human bg-human/10"
                    : "border-border",
                )}
              >
                <Text className="text-xs">{name}</Text>
              </Pressable>
            ))}
          </View>
          <SecretField
            placeholder={`Key for ${provider}`}
            busy={busy}
            save={(key) => save(provider, key)}
          />
        </>
      )}
    </Card>
  );
}
