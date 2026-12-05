import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { errorMessage, useSessionDiff, useSessionGit } from "@zerolux/chat";
import { DiffList } from "@/components/diff";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../../src/kernel";
import { useAccess } from "../../src/me";

/**
 * One file's changes in a session's folder, staged or not, line by line as git shows them.
 * Tapping a line, then another, picks the lines between to comment on: the note goes to the
 * session as the owner's input, naming the file and the lines.
 */
export default function DiffPage() {
  const { id, path, staged } = useLocalSearchParams<{
    id: string;
    path: string;
    staged: string;
  }>();
  const inIndex = staged === "true";
  const { chat, url } = useSession();
  const router = useRouter();
  const session = chat.sessions.find((s) => s.id === id);
  // Following a shared session shows the diff; working in it stages and comments.
  const { write } = useAccess(session);
  const { diff, error: readError } = useSessionDiff(
    id,
    path,
    inIndex,
    session?.output_at,
    url,
  );
  const git = useSessionGit(id, session?.output_at, url);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const move = async () => {
    setBusy(true);
    setError("");
    try {
      await (inIndex ? git.unstage([path]) : git.stage([path]));
      router.back();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen
      back
      title={path.split("/").at(-1) ?? path}
      subtitle={
        diff
          ? `${inIndex ? "Staged" : "Not staged"} · +${diff.added} -${diff.removed}`
          : path
      }
      action={
        write ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onPress={() => void move()}
          >
            <Text>{inIndex ? "Unstage" : "Stage"}</Text>
          </Button>
        ) : undefined
      }
    >
      <DiffList
        diff={diff}
        path={path}
        note={write ? (text) => chat.input(id, text) : undefined}
        header={
          error ? (
            <Text className="px-4 pb-2 text-sm text-destructive">{error}</Text>
          ) : null
        }
        empty={
          <Text
            className={cn(
              "px-4 py-2 text-sm",
              readError ? "text-destructive" : "text-faint",
            )}
          >
            {readError ||
              (diff?.binary
                ? "Binary file"
                : diff
                  ? "No changes here now."
                  : "Reading the diff…")}
          </Text>
        }
      />
    </Screen>
  );
}
