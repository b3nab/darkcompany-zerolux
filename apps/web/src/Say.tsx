import { useNavigate } from "react-router";
import {
  plainLine,
  questionAnswer,
  questionsOf,
  useSessionPreview,
} from "@zerolux/chat";
import type {
  Approval,
  Chat,
  ChatSession,
  Conversation,
  Perform,
} from "@zerolux/chat";
import { Button } from "@/components/ui/button";
import { useLatestSession } from "./session-output";

/** What a line of the board says at its end: where it is now, and what one can do about it. */
export interface Spoken {
  key: string;
  to: string;
  title: string;
  at: number;
  line?: string;
  tone?: "asks" | "failed";
  asks?: Approval;
  session?: ChatSession;
  conversation?: Conversation;
  room?: string;
}

const act = "h-7 rounded-md px-2.5 text-[13px]";

/** A session at work: the words it says now, else its step. */
export function Going({ session, chat }: { session: ChatSession; chat: Chat }) {
  session = useLatestSession(session);
  const { live, step } = useSessionPreview(session.id, chat.live);
  const words = live?.text.trim() || session.summary?.trim() || undefined;
  // The end of what it says is the news: it is what stays in sight.
  return live?.kind === "output" || !words ? (
    <span className="truncate font-mono text-[12.5px]">
      {step ?? words?.split("\n").at(-1) ?? "Thinking"}
    </span>
  ) : (
    <span className="truncate">{plainLine(words)}</span>
  );
}

/** What one can do about something that waits: allow, answer, join, sign in. */
export function Acts({
  one,
  chat,
  busy,
  perform,
  more,
}: {
  one: Spoken;
  chat: Chat;
  busy: boolean;
  perform: Perform;
  /** Shows the rest of it, where a press is not enough to answer. */
  more: () => void;
}) {
  const navigate = useNavigate();
  const { asks, session } = one;
  if (asks?.kind === "permission")
    return (
      <>
        <Button
          className={act}
          disabled={busy}
          onClick={() =>
            void perform(() => chat.decide(asks.id, "allow", { scope: "once" }))
          }
        >
          Allow once
        </Button>
        <Button
          variant="ghost"
          className={act}
          disabled={busy}
          onClick={() => void perform(() => chat.decide(asks.id, "deny", {}))}
        >
          Deny
        </Button>
      </>
    );
  if (asks) {
    const questions = asks.kind === "question" ? questionsOf(asks) : [];
    const [only] = questions;
    const quick =
      only &&
      questions.length === 1 &&
      !only.multiple &&
      only.options.length > 0 &&
      only.options.length <= 3 &&
      only.options.every((o) => o.label.length < 24);
    return quick ? (
      only.options.map((option) => (
        <Button
          key={option.label}
          variant="outline"
          title={option.description ?? undefined}
          className={act}
          disabled={busy}
          onClick={() => {
            const chosen = questionAnswer(
              questions,
              { [only.id]: [option.label] },
              {},
            );
            if (typeof chosen !== "string")
              void perform(() => chat.answer(asks.id, chosen));
          }}
        >
          {option.label}
        </Button>
      ))
    ) : (
      <Button className={act} onClick={more}>
        Answer
      </Button>
    );
  }
  if (one.room || session?.last_error === "signed_out")
    return (
      <Button
        variant="outline"
        className={act}
        onClick={() => navigate(one.to)}
      >
        {one.room ? "Join" : "Sign in"}
      </Button>
    );
  return null;
}
