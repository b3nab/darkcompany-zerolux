import { useState } from "react";
import { Link } from "react-router";
import type { Actor } from "./api";
import { cn } from "cn";
import {
  MessageCircleQuestionMarkIcon,
  ShieldCheckIcon,
  ShieldXIcon,
} from "lucide-react";
import {
  answerSummary,
  approvalLabels,
  permissionShown,
  requestLine,
  scopeLabels,
  scopesOf,
  sessionAccess,
  harnessLabels,
  useDenyReason,
} from "@zerolux/chat";
import type { Approval, Chat, Perform } from "@zerolux/chat";
import { HarnessMark } from "@/components/profile";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MessageText } from "@/components/message-text";
import { ActorMark } from "@/components/presence";
import { McpForm, QuestionForm } from "./RequestAnswer";
import { useMe } from "./AuthGate";

/** One request: who asks, for what, in which chat; only the owner answers it. */
export function ApprovalCard({
  approval,
  chat,
  actors,
  busy,
  perform,
  inDeck,
}: {
  approval: Approval;
  chat: Chat;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
  /** On the deck's card, link back to the session and chat. */
  inDeck?: boolean;
}) {
  const session = chat.sessions.find((s) => s.id === approval.session_id);
  const agent =
    actors.find((a) => a.id === approval.actor_id)?.name ??
    (session ? harnessLabels[session.harness] : "An agent");
  // A session's requests are its person's to answer; the others see whose answer they wait for.
  const { me } = useMe(actors);
  const mine = !!session && sessionAccess(session, me?.id).mine;
  const person = actors.find((a) => a.id === session?.owner_id)?.name;
  const conversation = chat.conversations.find(
    (c) => c.id === approval.conversation_id,
  );
  // A permission reads as what it would do: the command, the files, the plan.
  const shown =
    approval.kind === "permission" ? permissionShown(approval) : undefined;
  return (
    <article
      className={cn(
        "flex flex-col gap-3",
        !inDeck && "rounded-2xl bg-card p-4 shadow-xs ring-1 ring-border",
      )}
    >
      <div className="flex items-center gap-2.5">
        {approval.actor_id || !session ? (
          <ActorMark kind="agent" name={agent} className="size-6 text-[10px]" />
        ) : (
          <HarnessMark
            harness={session.harness}
            className="size-6 rounded-[6px] text-[9.5px]"
          />
        )}
        <h3 className="min-w-0 flex-1 text-[15px] font-semibold">
          {shown
            ? `${agent} ${shown.wants}`
            : approval.kind === "question"
              ? `${agent} asks you`
              : `${agent} asks: ${approval.summary}`}
        </h3>
        {/* Away from its session, which one asks: it opens it. */}
        {inDeck && session && (
          <Link
            to={`/console/${session.id}`}
            className="max-w-60 truncate text-[12.5px] text-faint hover:text-foreground max-sm:hidden"
          >
            {session.title}
          </Link>
        )}
      </div>
      {inDeck && conversation && (
        <Link
          to={`/chats/${conversation.id}`}
          className={buttonVariants({
            variant: "link",
            className: "h-auto self-start p-0",
          })}
        >
          Open «{conversation.title}»
        </Link>
      )}
      {shown && (shown.command || shown.files?.length || shown.text) && (
        <div className="flex flex-col gap-1.5 text-sm">
          {shown.command && (
            <pre className="max-h-48 overflow-y-auto rounded-lg bg-accent px-3.5 py-2.5 font-mono text-[12.5px] leading-5 break-all whitespace-pre-wrap">
              {shown.command}
            </pre>
          )}
          {shown.cwd && (
            <span className="font-mono text-xs text-muted-foreground">
              in {shown.cwd}
            </span>
          )}
          {shown.files?.map((file) => (
            <span key={file.path} className="flex gap-2 font-mono text-xs">
              <span className="min-w-0 flex-1 break-all">{file.path}</span>
              {file.added !== undefined && (
                <span className="text-success">+{file.added}</span>
              )}
              {file.removed !== undefined && (
                <span className="text-destructive">−{file.removed}</span>
              )}
            </span>
          ))}
          {shown.text && <MessageText text={shown.text} />}
        </div>
      )}
      {approval.status === "pending" && approval.submission === "failed" && (
        <p
          role="alert"
          data-submission={approval.submission}
          className="text-sm text-attention"
        >
          Couldn’t confirm delivery. The request is still open.
        </p>
      )}
      {approval.status !== "pending" ? (
        <p className="text-sm text-muted-foreground">
          {answerSummary(approval)} · {approvalLabels[approval.status]}
        </p>
      ) : !mine ? (
        <p className="text-sm text-muted-foreground">
          Waiting for {person ?? "the session's person"} to answer.
        </p>
      ) : approval.kind === "permission" ? (
        <PermissionChoice
          approval={approval}
          chat={chat}
          busy={busy}
          perform={perform}
        />
      ) : approval.kind === "question" ? (
        <QuestionForm
          approval={approval}
          chat={chat}
          busy={busy}
          perform={perform}
        />
      ) : (
        <McpForm
          approval={approval}
          chat={chat}
          busy={busy}
          perform={perform}
        />
      )}
    </article>
  );
}

/**
 * Allowed as far as the harness offers, the narrowest first; or denied, with what the session
 * should hear instead.
 */
function PermissionChoice({
  approval,
  chat,
  busy,
  perform,
}: {
  approval: Approval;
  chat: Chat;
  busy: boolean;
  perform: Perform;
}) {
  const [reason, setReason] = useDenyReason(approval);
  const [why, setWhy] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {scopesOf(approval).map((scope) => (
          <Button
            key={scope}
            variant={scope === "once" ? "default" : "outline"}
            disabled={busy}
            onClick={() =>
              void perform(() => chat.decide(approval.id, "allow", { scope }))
            }
          >
            {scopeLabels[scope]}
          </Button>
        ))}
        {!why && !reason && (
          <Button variant="ghost" disabled={busy} onClick={() => setWhy(true)}>
            Deny…
          </Button>
        )}
      </div>
      <form
        hidden={!why && !reason}
        className="flex gap-2 [[hidden]]:hidden"
        onSubmit={(event) => {
          event.preventDefault();
          void perform(() =>
            chat.decide(approval.id, "deny", {
              reason: reason.trim() || undefined,
            }),
          );
        }}
      >
        <Input
          autoFocus={why && !reason}
          aria-label="Reason"
          placeholder="What it should do instead (optional)"
          value={reason}
          onChange={(event) => {
            const next = event.target.value;
            setReason(() => next);
          }}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="outline" disabled={busy}>
          Deny
        </Button>
      </form>
    </div>
  );
}

/** An answered request as it stays in the session's work: what was asked and what you said. */
export function ApprovalReceipt({ approval }: { approval: Approval }) {
  const permission = approval.kind === "permission";
  const answer = answerSummary(approval);
  const Icon = !permission
    ? MessageCircleQuestionMarkIcon
    : approval.decision === "deny"
      ? ShieldXIcon
      : ShieldCheckIcon;
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-human/20 bg-human/5 px-3 py-1.5 text-[13px]">
      <Icon aria-hidden className="size-3.5 shrink-0 text-human" />
      <span className="min-w-0 flex-1 basis-28 truncate text-muted-foreground">
        {requestLine(approval)}
      </span>
      {answer && (
        <span className="max-w-[40%] shrink-0 truncate font-medium">
          {answer}
        </span>
      )}
      <span
        role="status"
        data-status={approval.status}
        className={cn(
          "font-mono text-[11px] text-faint",
          (approval.status === "uncertain" || approval.last_error) &&
            "text-attention",
        )}
      >
        {approval.submission === "resent" && (
          <span data-submission={approval.submission}>Sent again · </span>
        )}
        {approvalLabels[approval.status]}
      </span>
      {approval.last_error && (
        <span className="basis-full text-xs whitespace-pre-wrap text-attention [overflow-wrap:anywhere]">
          {approval.last_error}
        </span>
      )}
    </p>
  );
}
