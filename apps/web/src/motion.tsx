import { useContext, type ReactNode } from "react";
import { MotionConfig, MotionConfigContext } from "motion/react";
import { useMedia } from "./media";

const query = "(prefers-reduced-motion: reduce)";
const reduced = () =>
  typeof matchMedia === "function" && matchMedia(query).matches;

/** One listener for the whole window, including the marks on every row. */
export function MotionSettings({ children }: { children: ReactNode }) {
  const still = useMedia(query);
  return (
    <MotionConfig reducedMotion="user" skipAnimations={still}>
      {children}
    </MotionConfig>
  );
}

/** Imperative effects also follow changes made while this window is open. */
export const useReducedMotion = () =>
  useContext(MotionConfigContext).skipAnimations ?? reduced();

export const scrollBehavior = (): ScrollBehavior =>
  reduced() ? "auto" : "smooth";
