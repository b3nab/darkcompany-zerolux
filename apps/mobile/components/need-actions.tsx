import { useState } from "react";
import { View } from "react-native";
import { errorMessage } from "@zerolux/chat";
import type { Need } from "@zerolux/chat";
import { McpForm, QuestionForm } from "@/components/request-answer";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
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

/**
 * What settles a need where it is listed: Allow and Deny for a permission, its own card for a
 * question or a form. Nothing for a need that is no request: its row opens it.
 */
export function NeedActions({
  need,
  busy,
  act,
}: {
  need: Need;
  busy: boolean;
  act: (operation: () => Promise<void>) => Promise<void>;
}) {
  const { chat } = useSession();
  const approval = chat.approvals.find((a) => a.id === need.approvalId);
  if (!approval) return null;
  if (approval.kind !== "permission") {
    const Form = approval.kind === "question" ? QuestionForm : McpForm;
    return (
      <Form
        approval={approval}
        busy={busy}
        answer={(answer) => void act(() => chat.answer(approval.id, answer))}
      />
    );
  }
  return (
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
  );
}
