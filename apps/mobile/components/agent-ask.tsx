import { useState } from "react";
import { View } from "react-native";
import { ago, errorMessage } from "@zerolux/chat";
import type { Approval } from "@zerolux/chat";
import { PermissionWhat } from "@/components/approval-card";
import { McpForm, QuestionForm } from "@/components/request-answer";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { askShown } from "@/src/asks";
import { useSession } from "@/src/kernel";

/** One decision at a time on a screen: whether one goes on, and why the last one failed. */
export function useDeciding() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function act(operation: () => Promise<void>) {
    setBusy(true);
    try {
      await operation();
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, act };
}

/** Decide a permission or answer a question or form on the agent's row. */
export function AgentAsk({
  approval,
  busy,
  act,
}: {
  approval: Approval;
  busy: boolean;
  act: (operation: () => Promise<void>) => Promise<void>;
}) {
  const { chat } = useSession();
  const conversation = chat.conversations.find(
    (c) => c.id === approval.conversation_id,
  );
  const kind = { permission: "Permission", question: "Question", form: "Form" }[
    approval.kind
  ];
  const Form = approval.kind === "question" ? QuestionForm : McpForm;
  const { heading, shown } = askShown(approval);
  return (
    <View className="gap-3 border-t border-border p-4">
      <View className="gap-1">
        <Text className="text-xs text-faint" numberOfLines={1}>
          {[kind, ago(approval.created_at), conversation?.title]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {heading ? (
          <Text className="text-[15px] font-medium leading-5">{heading}</Text>
        ) : null}
      </View>
      {shown ? <PermissionWhat shown={shown} /> : null}
      {approval.kind === "permission" ? (
        <View className="flex-row gap-2">
          <Button
            className="flex-1"
            disabled={busy}
            onPress={() => void act(() => chat.decide(approval.id, "allow"))}
          >
            <Text>Allow</Text>
          </Button>
          <Button
            className="flex-1"
            variant="outline"
            disabled={busy}
            onPress={() => void act(() => chat.decide(approval.id, "deny"))}
          >
            <Text>Deny</Text>
          </Button>
        </View>
      ) : (
        <Form
          approval={approval}
          busy={busy}
          answer={(answer) => void act(() => chat.answer(approval.id, answer))}
        />
      )}
    </View>
  );
}
