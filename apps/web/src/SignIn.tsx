import { useEffect, useId, useRef, useState } from "react";
import {
  failureOf,
  harnessLabels,
  kernelUrl,
  useLogin,
  useSignedOut,
} from "@zerolux/chat";
import type {
  ChatSession,
  LoginPrompt,
  LoginStep,
  LoginTarget,
} from "@zerolux/chat";
import { cn } from "cn";
import { CircleAlertIcon, ExternalLinkIcon, LogInIcon } from "lucide-react";
import { Copy } from "@/components/tool-call";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { desktopConnection, desktopHere, openLink } from "./desktop";

/**
 * Whether this page runs on the kernel's own computer: there Claude Code opens the browser
 * itself, which returns to it on its own; anywhere else the browser shows a code to send.
 */
function onKernelComputer() {
  if (desktopHere()) return true;
  try {
    const { hostname } = new URL(kernelUrl() || location.origin);
    return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

/** What a sign-in showed: its page to open, its code for another device, or its own word. */
function Step({ step, working }: { step: LoginStep; working: boolean }) {
  switch (step.type) {
    case "auth_url":
      return (
        <div className="flex flex-col items-start gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void openLink(step.url)}
          >
            <ExternalLinkIcon />
            Sign-in page
          </Button>
          {step.instructions && (
            <p className="text-muted-foreground">{step.instructions}</p>
          )}
        </div>
      );
    case "device_code":
      return (
        <div className="flex flex-col items-start gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void openLink(step.verification_uri)}
          >
            <ExternalLinkIcon />
            {step.verification_uri.replace(/^https?:\/\//, "")}
          </Button>
          <p className="group/terminal flex items-center gap-1.5">
            <span className="font-mono text-lg font-medium tracking-[0.12em]">
              {step.user_code}
            </span>
            <Copy
              text={step.user_code}
              className="pointer-coarse:opacity-100"
            />
          </p>
        </div>
      );
    default:
      return (
        <p className="flex items-center gap-2 text-muted-foreground">
          {working && <Spinner aria-hidden className="size-3.5" />}
          {step.message}
        </p>
      );
  }
}

/** What a sign-in asks now: a choice among its options, or words, a code or a secret to send. */
function Prompt({
  prompt,
  busy,
  answer,
}: {
  prompt: LoginPrompt;
  busy: boolean;
  answer: (value: string) => Promise<unknown>;
}) {
  const [value, setValue] = useState("");
  const field = useId();
  if (prompt.kind === "select")
    return (
      <div
        role="group"
        aria-label={prompt.message}
        className="flex flex-col gap-1.5"
      >
        <p className="font-medium">{prompt.message}</p>
        {prompt.options?.map((option) => (
          <Button
            key={option.id}
            variant="outline"
            disabled={busy}
            onClick={() => void answer(option.id)}
            className="h-auto flex-col items-start gap-0.5 py-2 text-left whitespace-normal"
          >
            {option.label}
            {option.description && (
              <span className="text-xs font-normal text-muted-foreground">
                {option.description}
              </span>
            )}
          </Button>
        ))}
      </div>
    );
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const sent = value.trim();
        if (sent) void answer(sent).then(() => setValue(""));
      }}
    >
      <Label htmlFor={field}>{prompt.message}</Label>
      <div className="flex gap-2">
        <Input
          id={field}
          type={prompt.kind === "secret" ? "password" : "text"}
          autoComplete="off"
          autoFocus
          placeholder={prompt.placeholder}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className={cn(
            "h-8 min-w-0 flex-1",
            prompt.kind !== "text" && "font-mono text-[12.5px]",
          )}
        />
        <Button type="submit" size="sm" disabled={busy || !value.trim()}>
          Send
        </Button>
      </div>
    </form>
  );
}

/**
 * A sign-in on a computer, made from here whatever the harness: Sign in starts it there, or
 * takes up the one already waiting, and a dialog follows it, the page to sign in at, the code
 * for another device, what it asks, until it is done. Closed, it keeps waiting; Cancel ends it.
 */
export function SignIn({
  hostId,
  target,
  name,
  label = "Sign in",
  variant,
  disabled,
  now,
}: {
  hostId: string;
  target: LoginTarget;
  /** What is signed in to: "Claude Code", "Anthropic". */
  name: string;
  label?: string;
  variant?: "outline";
  disabled?: boolean;
  /** Asked for from elsewhere, as the tray does: it begins by itself, once. */
  now?: boolean;
}) {
  const { login, ready, busy, error, start, answer, cancel } = useLogin(
    hostId,
    target,
  );
  const [open, setOpen] = useState(false);
  const waiting = login?.state === "waiting";
  const begin = () => {
    setOpen(true);
    if (!waiting) void start({ browser: onKernelComputer() });
  };
  const begun = useRef(false);
  useEffect(() => {
    if (!now || !ready || begun.current) return;
    begun.current = true;
    begin();
    // Only being asked begins it, once it is known whether one waits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, ready]);
  // Done, there is nothing more to follow: also when its page returned by itself, with a
  // prompt still open.
  const done = login?.state === "done";
  useEffect(() => {
    if (done) setOpen(false);
  }, [done]);
  // The desktop opens a page to sign in at in the system's browser, once. Claude Code opens
  // its own on the kernel's computer.
  const page = login?.steps.findLast(
    (step): step is Extract<LoginStep, { type: "auth_url" }> =>
      step.type === "auth_url",
  )?.url;
  const opened = useRef<string>(undefined);
  useEffect(() => {
    if (
      !open ||
      !page ||
      opened.current === page ||
      !desktopConnection() ||
      target.harness === "claude-code"
    )
      return;
    opened.current = page;
    void openLink(page);
  }, [open, page, target.harness]);
  return (
    <>
      <Button
        size="sm"
        variant={variant}
        disabled={disabled || !ready}
        onClick={begin}
      >
        <LogInIcon />
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sign in to {name}</DialogTitle>
          </DialogHeader>
          <div aria-live="polite" className="flex flex-col gap-3">
            {!login && busy && <Spinner aria-label="Starting" />}
            {/* What an ended sign-in showed leads nowhere any more. */}
            {waiting &&
              login.steps.map((step, at) => (
                <Step
                  key={at}
                  step={step}
                  working={
                    step.type === "progress" && at === login.steps.length - 1
                  }
                />
              ))}
            {waiting && login.prompt && (
              <Prompt
                key={`${login.prompt.kind}:${login.prompt.message}`}
                prompt={login.prompt}
                busy={busy}
                answer={answer}
              />
            )}
            {(error || login?.state === "failed") && (
              <p
                role="alert"
                className="flex items-start gap-2 text-destructive"
              >
                <CircleAlertIcon
                  aria-hidden
                  className="mt-0.5 size-3.5 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {error || login?.error || "The sign-in failed"}
                </span>
              </p>
            )}
          </div>
          <DialogFooter>
            {!waiting && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void start({ browser: onKernelComputer() })}
              >
                Try again
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                if (waiting) void cancel();
              }}
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Above a session's box when its last turn failed because a sign-in of its harness is gone,
 * until it is made again, here or anywhere: whose it is, and Sign in. The session then goes on
 * as it is.
 */
export function SignedOut({
  session,
  hostId,
  busy,
  now,
}: {
  session: Pick<ChatSession, "harness" | "last_error" | "last_error_provider">;
  hostId: string;
  busy: boolean;
  now?: boolean;
}) {
  const gone = useSignedOut(session, hostId);
  if (!gone) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 rounded-md border border-attention/40 bg-card py-1.5 pr-1.5 pl-3 text-sm">
      <span className="flex items-center gap-2 text-attention">
        <CircleAlertIcon aria-hidden className="size-3.5 shrink-0" />
        {gone.label}
      </span>
      <SignIn
        // Another provider's sign-in is another one to follow.
        key={JSON.stringify(gone.target)}
        hostId={hostId}
        target={gone.target}
        name={gone.name}
        disabled={busy}
        now={now}
      />
    </div>
  );
}

/** Why an agent in a call does not answer, on its tile. */
export function Why({ children }: { children: string }) {
  return (
    <p
      title={children}
      className="line-clamp-2 max-w-full rounded-2xl bg-card px-3 py-1.5 text-[13px] leading-4.5 text-attention ring-1 ring-attention/35"
    >
      {children}
    </p>
  );
}

/**
 * In a call, on the tile of an agent that cannot answer: why, and the way back in where it is
 * its person's to take.
 */
export function CannotAnswer({
  session,
  hostId,
}: {
  session: ChatSession;
  /** The computer whose sign-in it is, for who may make it again. */
  hostId?: string;
}) {
  const gone = useSignedOut(session, hostId);
  const why =
    gone?.label ??
    (session.last_error === "signed_out"
      ? `${harnessLabels[session.harness] ?? session.harness} is signed out`
      : failureOf(session)) ??
    "It could not answer";
  return (
    <>
      <Why>{why}</Why>
      {gone && hostId && (
        <SignIn
          key={JSON.stringify(gone.target)}
          hostId={hostId}
          target={gone.target}
          name={gone.name}
        />
      )}
    </>
  );
}
