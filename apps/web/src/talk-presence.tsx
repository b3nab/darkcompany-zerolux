import { useEffect, useState } from "react";
import { talkOpen, talkState } from "@zerolux/chat";
import type { Talk, Talks } from "@zerolux/chat";
import SignalOrb from "./bits/SignalOrb";

/** How loud whoever speaks is, as it goes, for what is drawn from React. */
function useLevel(talks: Talks, moves: boolean) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!moves) return setLevel(0);
    const timer = setInterval(() => setLevel(talks.level()), 60);
    return () => clearInterval(timer);
  }, [talks, moves]);
  return level;
}

const ink = (name: string) =>
  getComputedStyle(document.documentElement)
    .getPropertyValue(`--color-${name}`)
    .trim() || "#888888";

/** Whoever one talks with, there: its light is the person's while it hears, its own as it speaks. */
export function Presence({
  talk,
  talks,
  size,
  working,
  onClick,
}: {
  talk: Talk;
  talks: Talks;
  size: number;
  working?: boolean;
  onClick?: () => void;
}) {
  const speaks = talk.turn === "speaking";
  const hears = talk.turn === "hearing" && talkOpen(talk);
  const level = useLevel(talks, speaks || hears);
  const tone =
    !talkOpen(talk) && !speaks ? "faint" : speaks ? "agent" : "human";
  const color = ink(tone);
  return (
    <SignalOrb
      size={size}
      state={
        speaks
          ? "speaking"
          : hears
            ? "listening"
            : working || talk.turn === "sending"
              ? "thinking"
              : "idle"
      }
      level={speaks || hears ? level : undefined}
      color={color}
      highlight={tone === "faint" ? "#ffffff" : "#fff6ea"}
      intensity={0.85}
      speed={0.7}
      followPointer={false}
      paused={!talkOpen(talk) && !speaks}
      onClick={onClick}
      ariaLabel={onClick && speaks ? "Stop reading" : talkState(talk)}
    />
  );
}
