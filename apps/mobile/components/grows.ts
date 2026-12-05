import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

/**
 * Something that takes the height left, as a message's body or a file's diff: each holder
 * between it and the height grows while it is there. Only where there is a height to take, as
 * a filled Sheet.
 */
export const Grows = createContext<(() => () => void) | undefined>(undefined);
/** What a place that has its height by itself gives: no holder above it to grow. */
export const nothing = () => () => {};

/** A part that takes the height left: the holders up to the height grow with it. */
export function useFill(fill: boolean | undefined) {
  const claim = useContext(Grows);
  useEffect(() => (fill ? claim?.() : undefined), [fill, claim]);
}

/** A holder between the height and what takes it: it grows while something in it does. */
export function useHolder() {
  const claim = useContext(Grows);
  const [count, setCount] = useState(0);
  const grows = count > 0;
  useEffect(() => (grows ? claim?.() : undefined), [grows, claim]);
  const mark = useCallback(() => {
    setCount((was) => was + 1);
    return () => setCount((was) => was - 1);
  }, []);
  return { grows, claim: claim ? mark : undefined };
}
