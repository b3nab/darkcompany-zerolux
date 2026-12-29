import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useLogin } from "@zerolux/chat";
import type { LoginTarget } from "@zerolux/chat";
import { FieldScroll } from "@/components/field-scroll";
import { Screen } from "@/components/screen";
import { SecretField } from "@/components/secret-field";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../src/kernel";

/**
 * A harness's sign-in on a computer, made from the phone, following what the harness shows.
 * One already waiting is taken up where it is; else one starts as the sheet opens, and its
 * page opens in the phone's browser. A code for another device is copied with a tap, and what
 * the sign-in asks is answered here. Done, the sheet closes. Closed before, the sign-in keeps
 * waiting; Cancel gives it up.
 */
export default function SignIn() {
  const { host, harness, provider, name } = useLocalSearchParams<{
    host: string;
    harness: LoginTarget["harness"];
    provider?: string;
    name: string;
  }>();
  const { url } = useSession();
  const router = useRouter();
  const { login, ready, busy, error, start, answer, cancel } = useLogin(
    host,
    harness === "pi" ? { harness, provider: provider ?? "" } : { harness },
    url,
  );
  // The sign-in this sheet follows: one it `found` waiting, or one it `started`.
  const [follows, setFollows] = useState<"found" | "started">();
  const begin = () => {
    setFollows("started");
    void start();
  };
  useEffect(() => {
    if (!ready || follows) return;
    if (login?.state === "waiting") setFollows("found");
    else begin();
    // Decided once, when what waits is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  const shown = follows ? login : undefined;
  const waiting = shown?.state === "waiting";
  // What a sign-in showed is its own: one that failed leaves only why.
  const steps = waiting ? shown.steps : [];
  const pages = steps.flatMap((step) =>
    step.type === "auth_url" ? [step.url] : [],
  );
  const page = follows === "started" ? pages[pages.length - 1] : undefined;
  useEffect(() => {
    if (page) void Linking.openURL(page);
  }, [page]);
  // The sign-in can end with its prompt still open, as when its page returns by itself.
  const done = shown?.state === "done";
  useEffect(() => {
    if (!done) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.back();
  }, [done, router]);
  const prompt = waiting ? shown.prompt : null;
  const failure = error || (shown?.state === "failed" && shown.error) || "";
  return (
    <Screen back="close" title="Sign in" subtitle={name}>
      <FieldScroll contentContainerClassName="gap-4 px-5 py-5">
        {steps.map((step, i) =>
          step.type === "auth_url" ? (
            <View key={i} className="gap-2">
              {step.instructions ? (
                <Text className="text-[15px] text-muted-foreground">
                  {step.instructions}
                </Text>
              ) : null}
              <Button
                variant="outline"
                className="self-start"
                onPress={() => void Linking.openURL(step.url)}
              >
                <Text>Sign-in page</Text>
              </Button>
            </View>
          ) : step.type === "device_code" ? (
            <View key={i} className="gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Copy the code"
                onPress={() => {
                  void Clipboard.setStringAsync(step.user_code);
                  void Haptics.selectionAsync();
                }}
              >
                <Text className="font-mono text-[26px] tracking-[0.12em]">
                  {step.user_code}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="link"
                onPress={() => void Linking.openURL(step.verification_uri)}
              >
                <Text className="text-[15px] text-human-foreground">
                  {step.verification_uri}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Text key={i} className="text-[15px] text-muted-foreground">
              {step.message}
            </Text>
          ),
        )}
        {prompt ? (
          <View className="gap-2">
            <Text className="text-[15px]">{prompt.message}</Text>
            {prompt.kind === "select" ? (
              <View className="overflow-hidden rounded-xl border border-border bg-card">
                {prompt.options?.map((option, i) => (
                  <Pressable
                    key={option.id}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => void answer(option.id)}
                    className={cn(
                      "px-3.5 py-3 active:bg-accent",
                      i > 0 && "border-t border-border",
                    )}
                  >
                    <Text className="text-[15.5px]">{option.label}</Text>
                    {option.description ? (
                      <Text className="text-[14.5px] text-muted-foreground">
                        {option.description}
                      </Text>
                    ) : null}
                  </Pressable>
                ))}
              </View>
            ) : (
              <SecretField
                plain={prompt.kind !== "secret"}
                placeholder={prompt.placeholder}
                busy={busy}
                label="Send"
                save={(value) => answer(value).then(() => true)}
              />
            )}
          </View>
        ) : null}
        {failure ? (
          <Text className="text-[15px] text-destructive">{failure}</Text>
        ) : null}
        {waiting ? (
          <>
            {prompt ? null : (
              <Text className="text-[14.5px] text-faint">
                Waiting for the sign-in…
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              hitSlop={8}
              onPress={() => void cancel().then(() => router.back())}
              className="self-start active:opacity-70"
            >
              <Text className="text-[14.5px] font-medium text-destructive">
                Cancel
              </Text>
            </Pressable>
          </>
        ) : failure ? (
          <Button
            variant="outline"
            className="self-start"
            disabled={busy}
            onPress={begin}
          >
            <Text>Try again</Text>
          </Button>
        ) : (
          <Text className="text-[14.5px] text-faint">Starting…</Text>
        )}
      </FieldScroll>
    </Screen>
  );
}
