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
import type { Approval, Conversation } from "@zerolux/chat";
import type { Chat, Perform } from "@zerolux/chat";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MessageText } from "@/components/message-text";
import { ActorMark, Eyebrow } from "@/components/presence";
import { McpForm, QuestionForm } from "./RequestAnswer";
import { useMe } from "./AuthGate";

const open = new Set<Approval["status"]>(["pending", "decided", "uncertain"]);
/** The requests still waiting for a decision or for the agent to receive it. */
export const openApprovals = (approvals: Approval[]) =>
  approvals.filter((a) => open.has(a.status));

/** Permission requests from agents: they stay here until the agent receives the decision. */
export function Approvals({
  chat,
  actors,
  busy,
  perform,
  show,
}: {
  chat: Chat;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
  show: (conversation: Conversation) => void;
}) {
  const current = openApprovals(chat.approvals);
  if (current.length === 0) return null;
  return (
    <section aria-label="Permission requests" className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <Eyebrow className="text-attention">Permission requests</Eyebrow>
        <span className="font-mono text-xs text-attention">
          {current.length}
        </span>
      </div>
      {current.map((approval) => (
        <ApprovalCard
          key={approval.id}
          approval={approval}
          chat={chat}
          actors={actors}
          busy={busy}
          perform={perform}
          show={show}
        />
      ))}
    </section>
  );
}

/** One request: who asks, for what, in which chat; only the owner answers it. */
export function ApprovalCard({
  approval,
  chat,
  actors,
  busy,
  perform,
  show,
  bare,
}: {
  approval: Approval;
  chat: Chat;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
  show?: (conversation: Conversation) => void;
  /** On a card of its own already: it draws none. */
  bare?: boolean;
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
        !bare && "rounded-2xl bg-card p-4 shadow-xs ring-1 ring-border",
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
        {show && session && (
          <Link
            to={`/console/${session.id}`}
            className="max-w-60 truncate text-[12.5px] text-faint hover:text-foreground max-sm:hidden"
          >
            {session.title}
          </Link>
        )}
      </div>
      {conversation && show && (
        <Button
          variant="link"
          className="h-auto self-start p-0"
          onClick={() => show(conversation)}
        >
          Open «{conversation.title}»
        </Button>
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
    <p className="flex min-w-0 items-center gap-2 rounded-md border border-human/20 bg-human/5 px-3 py-1.5 text-[13px]">
      <Icon aria-hidden className="size-3.5 shrink-0 text-human" />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {requestLine(approval)}
      </span>
      {answer && (
        <span className="max-w-[40%] shrink-0 truncate font-medium">
          {answer}
        </span>
      )}
      <span
        className={cn(
          "shrink-0 font-mono text-[11px] text-faint",
          approval.status === "uncertain" && "text-attention",
        )}
      >
        {approvalLabels[approval.status]}
      </span>
    </p>
  );
}
