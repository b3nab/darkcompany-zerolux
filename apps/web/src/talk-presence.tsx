import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { talkOpen, talkState } from "@zerolux/chat";
import type { RefObject } from "react";
import type { Talk, Talks } from "@zerolux/chat";
import SignalOrb from "./bits/SignalOrb";
import { useLights } from "./talk-light";

/** How loud whoever speaks is, as it goes, for what is drawn from React. */
function useLevel(talks: Talks, moves: boolean) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!moves) return setLevel(0);
    const timer = setInterval(() => setLevel(talks.level()), 50);
    return () => clearInterval(timer);
  }, [talks, moves]);
  return level;
}

/** Where the light was last seen: the next one comes from there. */
let seen: { at: DOMRect; when: number } | undefined;
/** What is pressed to talk is where the light is born. */
export const bornFrom = (at: Element) => {
  seen = { at: at.getBoundingClientRect(), when: performance.now() };
};

/** What takes the light's place comes from where it was last seen. */
export function useBorn(box: RefObject<HTMLElement | null>, moves = true) {
  useLayoutEffect(() => {
    const at = box.current;
    if (!at || !moves) return;
    const here = at.getBoundingClientRect();
    const from =
      seen && performance.now() - seen.when < 900 ? seen.at : undefined;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!still && at.animate && here.width) {
      const dx = from ? from.x + from.width / 2 - here.x - here.width / 2 : 0;
      const dy = from
        ? from.y + from.height / 2 - here.y - here.height / 2
        : 12;
      const scale = from ? from.width / here.width : 0.7;
      at.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
            opacity: from ? 1 : 0,
          },
          { transform: "none", opacity: 1 },
        ],
        { duration: 560, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
    return () => {
      const last = at.getBoundingClientRect();
      if (last.width) seen = { at: last, when: performance.now() };
    };
  }, [box, moves]);
}

/** Whoever one talks with, there: its light is the person's while it hears, its own as it speaks. */
export function Presence({
  talk,
  talks,
  size,
  working,
  onClick,
  label,
}: {
  talk: Talk;
  talks: Talks;
  size: number;
  working?: boolean;
  onClick?: () => void;
  /** What pressing it does. */
  label?: string;
}) {
  const lights = useLights();
  const speaks = talk.turn === "speaking";
  const hears = talk.turn === "hearing" && talkOpen(talk);
  const level = useLevel(talks, speaks || hears);
  // What it asks is the person's to answer, and the light with it.
  const thinks =
    !talk.asks &&
    !talk.error &&
    (working || talk.turn === "sending" || talk.turn === "opening");
  // While nobody speaks the light is of whoever has the next word.
  const light =
    speaks || (thinks && !hears)
      ? lights.agent
      : talkOpen(talk)
        ? lights.human
        : lights.faint;
  const box = useRef<HTMLDivElement>(null);
  useBorn(box);
  return (
    <div
      ref={box}
      data-talk-light
      className="relative z-10 shrink-0"
      style={{ width: size, height: size }}
    >
      <SignalOrb
        size={size}
        state={
          speaks
            ? "speaking"
            : hears
              ? "listening"
              : thinks
                ? "thinking"
                : "idle"
        }
        level={speaks || hears ? level : undefined}
        {...light}
        lift={0.7}
        intensity={1.05}
        speed={0.75}
        followPointer={false}
        paused={!talkOpen(talk) && !speaks && !thinks}
        onClick={onClick}
        ariaLabel={onClick ? (label ?? "Stop reading") : talkState(talk)}
      />
    </div>
  );
}

/** The same light, small and still: whom one talks with, wherever it is listed. */
export function LightMark({
  open,
  size = 14,
}: {
  open: boolean;
  size?: number;
}) {
  const lights = useLights();
  const { color, highlight, shade } = open ? lights.human : lights.faint;
  return (
    <span
      role="img"
      aria-label="Talking"
      style={{
        width: size,
        height: size,
        backgroundImage: `radial-gradient(circle at 62% 26%, ${highlight} 4%, ${color} 46%, ${shade} 96%)`,
      }}
      className="shrink-0 rounded-full"
    />
  );
}
