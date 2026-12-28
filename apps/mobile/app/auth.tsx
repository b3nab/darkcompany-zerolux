import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { errorMessage, ownerNameError } from "@zerolux/chat";
import type { Invitation } from "@zerolux/chat";
import { FieldScroll } from "@/components/field-scroll";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SafeArea } from "@/components/ui/native";
import { Text } from "@/components/ui/text";
import { WorkspaceMark } from "@/components/workspace-mark";
import { useAuthentication } from "../src/auth";
import { setPendingInvite, usePendingInvite } from "../src/invite";
import { keptName, useKernel, useOpenSession } from "../src/kernel";
import { signInHeading } from "../src/sign-in";

/** Signing in to the open kernel, once for all its workspaces: as its first account, or invited. */
export default function Authenticate() {
  const auth = useAuthentication();
  const kernel = useKernel();
  const router = useRouter();
  const session = useOpenSession();
  const [existing, setExisting] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  // Joining with an invitation: it is read with no account, and says when it is used up.
  const invite = usePendingInvite();
  const [invitation, setInvitation] = useState<Invitation>();
  const [inviteError, setInviteError] = useState("");
  const health = auth?.health;
  const read = auth?.invitation;
  useEffect(() => {
    if (!invite || !health || !read) return;
    let current = true;
    read(invite.base, invite.token).then(
      (next) => current && setInvitation(next),
      (e: unknown) => current && setInviteError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
    // Read again when the kernel is verified again, not at every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invite, health]);
  if (!auth) return null;
  const joining = invite && !inviteError ? invite.token : undefined;
  const setup = auth.health?.auth.setup_required ?? false;
  const signup = (setup || Boolean(joining)) && !existing;
  const invalid =
    !email.trim() ||
    !password ||
    (signup &&
      (Boolean(ownerNameError(name)) ||
        !password ||
        confirmation !== password));

  async function submit() {
    if (!auth || auth.busy || auth.loading || invalid || !auth.health) return;
    setError("");
    const accepted = signup
      ? await auth.signUp(name, email, password, joining)
      : await auth.signIn(email, password);
    if (accepted) {
      setPassword("");
      setConfirmation("");
    }
  }
  async function changeKernel() {
    const held = session?.chat.leaveReason();
    if (held) return setError(held);
    try {
      if (kernel.here) await kernel.forget(kernel.here);
    } catch (error) {
      setError(errorMessage(error));
    }
  }

  const current = kernel.current;
  const host = kernel.here ? new URL(kernel.here).host : undefined;
  // The workspace invited to, or to open once signed in by its name on this phone; else the
  // kernel, by its computer's name where it says it.
  const title =
    (joining ? invitation?.workspace : undefined) ||
    (current ? keptName(current) : undefined) ||
    auth.health?.workspace?.name ||
    auth.health?.computer ||
    host ||
    "ZeroLux";
  const others = kernel.kernels.length > 1;
  // Its kernel did not answer: said in a line, the network's own words left out.
  const offline = !auth.loading && !auth.health && Boolean(auth.error);
  const { address, line } = signInHeading({
    title,
    host,
    offline,
    loading: auth.loading,
    inviteError: invite ? inviteError : undefined,
    joining: Boolean(joining),
    invitation,
    signup,
  });
  return (
    <SafeArea className="flex-1 bg-background">
      <FieldScroll contentContainerClassName="grow justify-center gap-5 p-6">
        <View className="flex-row items-center gap-3.5">
          {current ? (
            <WorkspaceMark id={current.id} name={title} size="lg" />
          ) : null}
          <View className="min-w-0 flex-1">
            <Text className="text-[28px] font-semibold tracking-tight">
              {joining ? "Join " : ""}
              {title}
            </Text>
            {address ? (
              <Text className="font-mono text-[13px] text-muted-foreground">
                {address}
              </Text>
            ) : null}
          </View>
        </View>
        {line ? (
          <Text className="text-base leading-6 text-muted-foreground">
            {line}
          </Text>
        ) : null}
        {auth.health && !auth.loading && (
          <>
            {signup && (
              <View className="gap-2">
                <Text className="text-[15px]">Your name</Text>
                <Input
                  accessibilityLabel="Your name"
                  value={name}
                  onChangeText={setName}
                  autoComplete="name"
                  editable={!auth.busy}
                />
                {name && ownerNameError(name) ? (
                  <Text className="text-[15px] text-destructive">
                    {ownerNameError(name)}
                  </Text>
                ) : null}
              </View>
            )}
            <View className="gap-2">
              <Text className="text-[15px]">Email</Text>
              <Input
                accessibilityLabel="Email"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                editable={!auth.busy}
              />
            </View>
            <View className="gap-2">
              <Text className="text-[15px]">Password</Text>
              <Input
                accessibilityLabel="Password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete={signup ? "new-password" : "current-password"}
                editable={!auth.busy}
                onSubmitEditing={() => void submit()}
              />
            </View>
            {signup && (
              <View className="gap-2">
                <Text className="text-[15px]">Confirm password</Text>
                <Input
                  accessibilityLabel="Confirm password"
                  value={confirmation}
                  onChangeText={setConfirmation}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  editable={!auth.busy}
                  onSubmitEditing={() => void submit()}
                />
                {confirmation && confirmation !== password ? (
                  <Text className="text-[15px] text-destructive">
                    The passwords do not match.
                  </Text>
                ) : null}
              </View>
            )}
            <Button
              disabled={auth.busy || Boolean(invalid)}
              onPress={() => void submit()}
            >
              <Text>
                {auth.busy
                  ? "Please wait…"
                  : signup
                    ? joining
                      ? "Join"
                      : "Create account"
                    : "Sign in"}
              </Text>
            </Button>
            {(setup || joining) && (
              <Button
                variant="ghost"
                disabled={auth.busy}
                onPress={() => {
                  setExisting(!existing);
                  setPassword("");
                }}
              >
                <Text>
                  {existing
                    ? "Create an account instead"
                    : "Already created an account? Sign in"}
                </Text>
              </Button>
            )}
          </>
        )}
        {error || (auth.error && !offline) ? (
          <Text
            accessibilityRole="alert"
            className="text-[15px] text-destructive"
          >
            {error || auth.error}
          </Text>
        ) : null}
        {!auth.loading && (
          <Button
            variant="outline"
            disabled={auth.busy}
            onPress={() => void auth.refresh()}
          >
            <Text>{offline ? "Try again" : "Verify connection again"}</Text>
          </Button>
        )}
        {others ? (
          <Button
            variant="ghost"
            disabled={auth.busy}
            onPress={() => router.push("/workspaces")}
          >
            <Text>Choose another workspace</Text>
          </Button>
        ) : null}
        <Button
          variant="ghost"
          disabled={auth.busy}
          onPress={() => {
            if (!invite && others) return router.push("/workspace-add");
            setPendingInvite(null);
            void changeKernel();
          }}
        >
          <Text>
            {invite
              ? "Use another link"
              : others
                ? "Connect a kernel"
                : "Connect to another kernel"}
          </Text>
        </Button>
      </FieldScroll>
    </SafeArea>
  );
}
