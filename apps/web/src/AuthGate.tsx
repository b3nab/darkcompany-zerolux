import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";
import {
  activeActors,
  whoAmI,
  type Actor,
  type AuthConnection,
  type AuthHealth,
  type AuthIdentity,
  type Invitation,
} from "@zerolux/chat";
import { windowDragProps } from "./desktop";
import { Flow } from "./Flow";
import { ownerNameError } from "./OwnerOnboarding";
import { WindowControls } from "./components/window-controls";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";

interface Authentication {
  /** The signed-in account in this workspace. */
  identity: AuthIdentity;
  /** The kernel's sign-in, for the account's own pages: password and devices. */
  account: AuthConnection;
  busy: boolean;
  error: string;
  signOut(): Promise<void>;
  /** Why the workspace cannot be left now, said where leaving is refused; none, it can. */
  guard(leaveReason: () => string | undefined): () => void;
}
export const AuthenticationContext = createContext<Authentication | null>(null);
export const useAuthentication = () => useContext(AuthenticationContext);

/**
 * Who is using the app: the person signed in (`me`), and whether they own the workspace. A
 * kernel without sign-in has only its owner.
 */
export function useMe(actors: Actor[]) {
  const authentication = useAuthentication();
  return whoAmI(
    authentication?.identity,
    activeActors(actors),
    authentication !== null,
  );
}

/** A page before any workspace's own: what it says, and beside it the lines that will run. */
export function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-dvh overflow-hidden bg-background text-foreground max-md:flex-col-reverse max-md:justify-end">
      <div
        className="absolute inset-x-0 top-0 z-10 flex h-10 items-center justify-end"
        {...windowDragProps()}
      >
        <WindowControls />
      </div>
      <main className="flex w-full max-w-md shrink-0 flex-col justify-center gap-4 px-6 py-12 max-md:max-w-none max-md:pt-4 md:pl-16">
        {children}
      </main>
      <div
        aria-hidden
        className="relative min-w-0 max-md:h-52 md:flex-1 md:[mask-image:linear-gradient(to_right,transparent,#000_30%)]"
      >
        {children && <Flow />}
      </div>
    </div>
  );
}

/** What signing in submits: a new account, with its name, or an existing one. */
export interface Credentials {
  name?: string;
  email: string;
  password: string;
}

/**
 * Signing in to a kernel, once for all its workspaces: its first account while it has none,
 * an account of one's own with an invitation, or the account one has.
 */
export function SignIn({
  health,
  invitation,
  invitationError,
  place,
  busy,
  error,
  submit,
}: {
  health: AuthHealth;
  invitation?: Invitation;
  invitationError?: string;
  /** What the kernel is called here: its host, or an older kernel's workspace. */
  place: string;
  busy: boolean;
  error: string;
  submit: (credentials: Credentials) => void;
}) {
  const [existing, setExisting] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  // A new account: the kernel's first, or one with an invitation.
  const open = !!invitation || health.auth.setup_required;
  const creating = open && !existing;
  const blocked =
    busy ||
    (creating &&
      (Boolean(ownerNameError(name)) ||
        !password ||
        confirmation !== password));
  return (
    <>
      <p className="text-[12.5px] text-muted-foreground">ZeroLux · {place}</p>
      <h1 className="text-[26px] font-medium tracking-[-0.01em]">
        {invitation
          ? `Join ${invitation.workspace}`
          : creating
            ? "Create account"
            : "Sign in"}
      </h1>
      {invitation && (
        <p className="text-sm text-muted-foreground">
          Invited by {invitation.invited_by}
        </p>
      )}
      {(error || invitationError) && (
        <p role="alert" className="text-sm text-destructive">
          {error || invitationError}
        </p>
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked)
            submit({ name: creating ? name : undefined, email, password });
        }}
      >
        {creating && (
          <>
            <Label htmlFor="auth-name">Your name</Label>
            <Input
              id="auth-name"
              autoComplete="name"
              required
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
            {name && ownerNameError(name) && (
              <p className="text-sm text-destructive">{ownerNameError(name)}</p>
            )}
          </>
        )}
        <Label htmlFor="auth-email">Email</Label>
        <Input
          id="auth-email"
          type="email"
          autoComplete="username"
          required
          value={email}
          disabled={busy}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Label htmlFor="auth-password">Password</Label>
        <Input
          id="auth-password"
          type="password"
          autoComplete={creating ? "new-password" : "current-password"}
          required
          value={password}
          disabled={busy}
          onChange={(event) => setPassword(event.target.value)}
        />
        {creating && (
          <>
            <Label htmlFor="auth-confirmation">Confirm password</Label>
            <Input
              id="auth-confirmation"
              type="password"
              autoComplete="new-password"
              required
              value={confirmation}
              disabled={busy}
              onChange={(event) => setConfirmation(event.target.value)}
            />
            {confirmation && confirmation !== password && (
              <p className="text-xs text-destructive">
                The passwords do not match.
              </p>
            )}
          </>
        )}
        <Button type="submit" className="self-start" disabled={blocked}>
          {busy
            ? "Please wait…"
            : invitation
              ? creating
                ? "Create account and join"
                : "Sign in and join"
              : creating
                ? "Create account"
                : "Sign in"}
        </Button>
      </form>
      {open && (
        <Button
          variant="ghost"
          className="self-start"
          disabled={busy}
          onClick={() => {
            setExisting((value) => !value);
            setPassword("");
          }}
        >
          {existing ? "Create an account" : "Sign in instead"}
        </Button>
      )}
    </>
  );
}
