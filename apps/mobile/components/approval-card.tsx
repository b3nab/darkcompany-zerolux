import { useState } from "react";
import { TextInput, View } from "react-native";
import {
  MessageCircleQuestionMarkIcon,
  ShieldCheckIcon,
  ShieldXIcon,
} from "lucide-react-native";
import { useCSSVariable } from "uniwind";
import {
  answerSummary,
  approvalLabels,
  permissionShown,
  requestLine,
  scopeLabels,
  scopesOf,
  useDenyReason,
} from "@zerolux/chat";
import type {
  Approval,
  ApprovalScope,
  FormAnswer,
  PermissionShown,
  QuestionAnswer,
  RowFace,
} from "@zerolux/chat";
import { Face } from "@/components/list-row";
import { ActorMark } from "@/components/member";
import { MessageBody } from "@/components/message-body";
import { McpForm, QuestionForm } from "@/components/request-answer";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type Decide = (
  decision: "allow" | "deny",
  options?: { scope?: ApprovalScope; reason?: string },
) => void;

/**
 * What an agent asks: a permission, a question or an MCP form. Only the owner answers: a
 * permission once, for the session or always, as the request offers, or no with a reason.
 */
export function ApprovalCard({
  approval,
  agent,
  face,
  busy,
  decide,
  answer,
}: {
  approval: Approval;
  agent: string;
  /** Who asks, when not an agent by its name. */
  face?: RowFace;
  busy: boolean;
  decide: Decide;
  answer: (answer: QuestionAnswer | FormAnswer) => void;
}) {
  const [reason, setReason] = useDenyReason(approval);
  const scopes = scopesOf(approval);
  // A permission reads as what it would do: the command, the files, the plan.
  const shown =
    approval.kind === "permission" ? permissionShown(approval) : undefined;
  return (
    <View className="gap-3.5 rounded-[22px] border border-border bg-card p-4">
      <View className="flex-row items-center gap-2.5">
        {face ? (
          <Face face={face} size="sm" />
        ) : (
          <ActorMark kind="agent" name={agent} size="sm" />
        )}
        <Text className="flex-1 text-[16px] font-semibold">
          {shown
            ? `${agent} ${shown.wants}`
            : approval.kind === "question"
              ? `${agent} asks you`
              : `${agent} asks: ${approval.summary}`}
        </Text>
      </View>
      {shown ? <PermissionWhat shown={shown} /> : null}
      {approval.kind !== "permission" ? (
        approval.status === "pending" ? (
          approval.kind === "question" ? (
            <QuestionForm approval={approval} busy={busy} answer={answer} />
          ) : (
            <McpForm approval={approval} busy={busy} answer={answer} />
          )
        ) : (
          <Text className="text-[15px] text-muted-foreground">
            {answerSummary(approval)} · {approvalLabels[approval.status]}
          </Text>
        )
      ) : approval.status === "pending" ? (
        <Permission
          scopes={scopes}
          busy={busy}
          reason={reason}
          write={(next) => setReason(() => next)}
          decide={decide}
        />
      ) : (
        <Text className="text-[15px] text-muted-foreground">
          {answerSummary(approval)} · {approvalLabels[approval.status]}
        </Text>
      )}
    </View>
  );
}

/** Yes once, or for longer; or no, with why if one wants to say it. */
function Permission({
  scopes,
  busy,
  reason,
  write,
  decide,
}: {
  scopes: ApprovalScope[];
  busy: boolean;
  reason: string;
  write: (reason: string) => void;
  decide: Decide;
}) {
  const [denying, setDenying] = useState(!!reason);
  const faint = String(useCSSVariable("--color-faint"));
  const [once, ...longer] = scopes;
  if (denying)
    return (
      <View className="gap-2.5">
        <TextInput
          value={reason}
          onChangeText={write}
          placeholder="Why not? It reads it (optional)"
          placeholderTextColor={faint}
          multiline
          autoFocus
          accessibilityLabel="Reason for denying"
          className="max-h-28 min-h-11 rounded-xl border border-input px-3.5 py-2.5 font-sans text-[16px] text-foreground"
        />
        <View className="flex-row flex-wrap gap-2">
          <Button
            disabled={busy}
            onPress={() =>
              decide("deny", { reason: reason.trim() || undefined })
            }
          >
            <Text>Deny</Text>
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onPress={() => {
              write("");
              setDenying(false);
            }}
          >
            <Text>Back</Text>
          </Button>
        </View>
      </View>
    );
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap gap-2">
        {once ? (
          <Button
            className="flex-1"
            disabled={busy}
            onPress={() => decide("allow", { scope: once })}
          >
            <Text>{longer.length ? scopeLabels[once] : "Allow"}</Text>
          </Button>
        ) : null}
        <Button
          variant="outline"
          className="flex-1"
          disabled={busy}
          onPress={() => setDenying(true)}
        >
          <Text>Deny…</Text>
        </Button>
      </View>
      {longer.length ? (
        <View className="flex-row flex-wrap">
          {longer.map((scope) => (
            <Button
              key={scope}
              size="sm"
              variant="ghost"
              disabled={busy}
              onPress={() => decide("allow", { scope })}
            >
              <Text className="text-muted-foreground">
                {scopeLabels[scope]}
              </Text>
            </Button>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** What a permission would do: the command and where, the files, or what it says. */
function PermissionWhat({ shown }: { shown: PermissionShown }) {
  if (!shown.command && !shown.files?.length && !shown.text) return null;
  return (
    <View className="gap-1.5">
      {shown.command ? (
        <Text
          selectable
          className="rounded-xl bg-foreground/6 px-3.5 py-3 font-mono text-[13px] leading-[19px]"
        >
          {shown.command}
        </Text>
      ) : null}
      {shown.cwd ? (
        <Text className="font-mono text-[12.5px] text-muted-foreground">
          in {shown.cwd}
        </Text>
      ) : null}
      {shown.files?.map((file) => (
        <View key={file.path} className="flex-row gap-2">
          <Text selectable className="flex-1 font-mono text-[12.5px]">
            {file.path}
          </Text>
          {file.added !== undefined ? (
            <Text className="font-mono text-[12.5px] text-success">
              +{file.added}
            </Text>
          ) : null}
          {file.removed !== undefined ? (
            <Text className="font-mono text-[12.5px] text-destructive">
              −{file.removed}
            </Text>
          ) : null}
        </View>
      ))}
      {shown.text ? <MessageBody text={shown.text} /> : null}
    </View>
  );
}

/** An answered request as it stays in the session's work: what was asked and what you said. */
export function ApprovalReceipt({
  approval,
  waitingFor,
}: {
  approval: Approval;
  /** Who decides it while it waits, when that is not you: its session's person. */
  waitingFor?: string;
}) {
  const human = String(useCSSVariable("--color-human"));
  const permission = approval.kind === "permission";
  const answer = answerSummary(approval);
  const Icon = !permission
    ? MessageCircleQuestionMarkIcon
    : approval.decision === "deny"
      ? ShieldXIcon
      : ShieldCheckIcon;
  return (
    <View className="flex-row items-center gap-2 rounded-xl border border-border bg-card px-3 py-1.5">
      <Icon color={human} size={14} strokeWidth={1.75} />
      <Text
        numberOfLines={1}
        className="min-w-0 flex-1 text-[14.5px] text-muted-foreground"
      >
        {requestLine(approval)}
      </Text>
      {answer ? (
        <Text
          numberOfLines={1}
          className="max-w-[40%] text-[14.5px] font-medium"
        >
          {answer}
        </Text>
      ) : null}
      <Text
        className={cn(
          "text-faint text-[13px]",
          approval.status === "uncertain" && "text-attention",
        )}
      >
        {approval.status === "pending" && waitingFor
          ? `Waiting for ${waitingFor}`
          : approvalLabels[approval.status]}
      </Text>
    </View>
  );
}
