import { useEffect, useState } from "react";
import Threads from "./bits/Threads";

const read = () => {
  const from = getComputedStyle(document.documentElement);
  return {
    ink: from.getPropertyValue("--color-foreground").trim() || "#141c19",
    light: from.getPropertyValue("--color-human").trim() || "#e8500a",
  };
};

/** Lines that leave together and part, before there is any work of one's own to draw. */
export function Flow({ paused }: { paused?: boolean }) {
  const [colors, setColors] = useState(read);
  useEffect(() => {
    const again = () => setColors(read());
    const light = matchMedia("(prefers-color-scheme: dark)");
    const root = new MutationObserver(again);
    root.observe(document.documentElement, { attributes: true });
    light.addEventListener("change", again);
    return () => {
      root.disconnect();
      light.removeEventListener("change", again);
    };
  }, []);
  return (
    <Threads
      color={colors.ink}
      lineCount={26}
      thickness={0.9}
      softness={0.5}
      distance={0.34}
      amplitude={1.5}
      speed={0.35}
      angle={0}
      split={0.02}
      fray={0.35}
      taper={0.72}
      brightness={1.7}
      paused={paused}
    />
  );
}
