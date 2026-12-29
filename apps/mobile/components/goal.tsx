import { useState } from "react";
import { Alert, Pressable, TextInput, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  clearSessionGoal,
  errorMessage,
  goalStatusLabels,
  goalWays,
  setSessionGoal,
  tokenCount,
  useKeptEdit,
  useSessionGoal,
} from "@zerolux/chat";
import type { ChatSession, GoalChange, SessionGoal } from "@zerolux/chat";
import { FieldScroll } from "@/components/field-scroll";
import { PageSheet } from "@/components/page-sheet";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useSession } from "../src/kernel";
import { useAccess } from "../src/me";

/** How long it has worked toward it, in hours and minutes. */
function spent(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * In About, for a session whose harness has goals: the one it works toward on its own, turn
 * after turn, with what it has spent where that is counted; who works in the session sets,
 * changes or clears it, and pauses, resumes or closes it where its harness takes that.
 */
export function GoalSection({ session }: { session: ChatSession }) {
  const { chat, url } = useSession();
  const { read, write } = useAccess(session);
  const goal = useSessionGoal(session.id, chat.live);
  // The objective being written, kept for the session as on the web.
  const [editing, setEditing] = useKeptEdit("goal", [
    { id: session.id, text: goal?.objective ?? "" },
  ]);
  const edit = () =>
    setEditing({ id: session.id, text: goal?.objective ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ways = goalWays(session.harness);
  if (!ways || !read) return null;
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const change = (next: GoalChange) =>
    void act(() => setSessionGoal(session.id, next, url));
  return (
    <View className="gap-2">
      <Text className="text-[15px] text-faint">Goal</Text>
      {goal ? (
        <View className="gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3">
          <Text className="text-[15.5px] leading-[21px]">{goal.objective}</Text>
          <Text className="text-[13.5px] text-faint">
            {goalStatusLabels[goal.status]}
            {goal.tokens_used !== null
              ? ` · ${tokenCount(goal.tokens_used)}${
                  goal.token_budget !== null
                    ? ` of ${tokenCount(goal.token_budget)}`
                    : ""
                } tokens`
              : ""}
            {goal.time_used_seconds !== null
              ? ` · ${spent(goal.time_used_seconds)}`
              : ""}
          </Text>
          {write ? (
            <View className="flex-row flex-wrap gap-2">
              {!ways.states ? null : goal.status === "active" ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onPress={() => change({ status: "paused" })}
                >
                  <Text>Pause</Text>
                </Button>
              ) : goal.status !== "complete" ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onPress={() => change({ status: "active" })}
                >
                  <Text>Resume</Text>
                </Button>
              ) : null}
              {ways.states && goal.status !== "complete" ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onPress={() => change({ status: "complete" })}
                >
                  <Text>Done</Text>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onPress={edit}
              >
                <Text>Edit</Text>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onPress={() =>
                  Alert.alert("Clear the goal?", undefined, [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Clear",
                      style: "destructive",
                      onPress: () =>
                        void act(() => clearSessionGoal(session.id, url)),
                    },
                  ])
                }
              >
                <Text className="text-destructive">Clear</Text>
              </Button>
            </View>
          ) : null}
        </View>
      ) : write ? (
        <Button variant="outline" disabled={busy} onPress={edit}>
          <Text>Set a goal</Text>
        </Button>
      ) : (
        <Text className="text-[13.5px] text-faint">No goal.</Text>
      )}
      {error ? (
        <Text className="text-[13.5px] text-destructive">{error}</Text>
      ) : null}
      <PageSheet
        open={!!editing && write}
        onClose={() => setEditing(undefined)}
      >
        <GoalForm
          goal={goal}
          budgeted={ways.budget}
          objective={editing?.text ?? ""}
          write={(text) => setEditing({ id: session.id, text })}
          save={async (objective, budget) => {
            const saved = await act(() =>
              setSessionGoal(
                session.id,
                !ways.states
                  ? { objective }
                  : goal
                    ? { objective, token_budget: budget }
                    : {
                        objective,
                        status: "active",
                        ...(budget === null ? {} : { token_budget: budget }),
                      },
                url,
              ),
            );
            if (saved) setEditing(undefined);
          }}
          busy={busy}
          error={error}
          close={() => setEditing(undefined)}
        />
      </PageSheet>
    </View>
  );
}

/** A goal's objective and, where its harness takes them, the tokens it may spend. */
function GoalForm({
  goal,
  budgeted,
  objective,
  write,
  save,
  busy,
  error,
  close,
}: {
  goal: SessionGoal | null;
  budgeted: boolean;
  /** The objective, kept by whoever shows the form. */
  objective: string;
  write: (objective: string) => void;
  save: (objective: string, budget: number | null) => Promise<void>;
  busy: boolean;
  error: string;
  close: () => void;
}) {
  const faint = String(useCSSVariable("--color-faint"));
  const [budget, setBudget] = useState(
    goal?.token_budget != null ? String(goal.token_budget) : "",
  );
  const tokens = budget.trim() ? Number(budget.replace(/[^\d]/g, "")) : null;
  const ready = objective.trim() && (tokens === null || tokens > 0);
  return (
    <View className="flex-1 bg-background">
      <View className="flex-row flex-wrap items-center justify-between border-b border-border px-5 py-3">
        <Pressable accessibilityRole="button" onPress={close} hitSlop={12}>
          <Text className="text-base text-muted-foreground">Cancel</Text>
        </Pressable>
        <Text className="text-[17px] font-semibold">Goal</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy || !ready }}
          disabled={busy || !ready}
          onPress={() => void save(objective.trim(), tokens)}
          hitSlop={12}
          className="disabled:opacity-40"
        >
          <Text className="text-base font-medium">Save</Text>
        </Pressable>
      </View>
      <FieldScroll contentContainerClassName="gap-5 px-5 py-5">
        <View className="gap-2">
          <Text className="text-[15px] font-medium">What it works toward</Text>
          <TextInput
            accessibilityLabel="What it works toward"
            value={objective}
            onChangeText={write}
            multiline
            autoFocus
            placeholder="All tests pass on the new parser"
            placeholderTextColor={faint}
            textAlignVertical="top"
            className="min-h-28 rounded-xl border border-input bg-card px-3 py-2.5 font-sans text-[15.5px] leading-[21px] text-foreground"
          />
        </View>
        {budgeted ? (
          <View className="gap-2">
            <Text className="text-[15px] font-medium">Token budget</Text>
            <TextInput
              accessibilityLabel="Token budget"
              value={budget}
              onChangeText={setBudget}
              keyboardType="number-pad"
              placeholder="None"
              placeholderTextColor={faint}
              className="rounded-xl border border-input bg-card px-3 py-2.5 font-mono text-[15px] text-foreground"
            />
            <Text className="text-[13.5px] text-faint">
              It stops when it has spent these tokens; empty, it has no limit.
            </Text>
          </View>
        ) : null}
        {error ? (
          <Text className="text-[15px] text-destructive">{error}</Text>
        ) : null}
      </FieldScroll>
    </View>
  );
}
