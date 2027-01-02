import { useEffect, useState } from "react";

/** A light as it is drawn: its body, where it is brightest, and what its dark side is made of. */
export interface Light {
  color: string;
  highlight: string;
  shade: string;
}

const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b]
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const line = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const gamma = (v: number) =>
  v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055;

/** A color's hue, in OKLCH degrees, and how much of it there is. */
function hueOf(color: string) {
  const n = parseInt(color.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) =>
    line(v / 255),
  ) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const c = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    hue: ((Math.atan2(c, a) * 180) / Math.PI + 360) % 360,
    chroma: Math.hypot(a, c),
  };
}
function oklch(L: number, C: number, hue: number) {
  const a = C * Math.cos((hue * Math.PI) / 180);
  const b = C * Math.sin((hue * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return hex(
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  );
}

/**
 * The light of a theme's color. Its dark side keeps a color of its own: under a warm light the
 * red of a dawn, under a cold one the blue of deep water, never black.
 */
export function lightOf(color: string): Light {
  const { hue, chroma } = hueOf(color);
  // A theme in black and white: a pearl, warm where the light falls.
  if (chroma < 0.03)
    return {
      color: oklch(0.84, 0.035, 70),
      highlight: oklch(0.985, 0.012, 90),
      shade: oklch(0.5, 0.075, 290),
    };
  const warm = hue < 115 || hue > 330;
  return {
    color: warm
      ? oklch(0.7, 0.205, hue)
      : hue > 235
        ? oklch(0.58, 0.2, hue)
        : oklch(0.69, 0.125, hue),
    highlight: oklch(
      warm ? 0.9 : 0.965,
      warm ? 0.085 : 0.055,
      warm ? hue + 32 : hue + 4,
    ),
    shade: warm
      ? oklch(0.48, 0.19, 15)
      : hue > 235
        ? oklch(0.34, 0.17, hue + 12)
        : oklch(0.38, 0.13, 258),
  };
}

/** With the microphone closed: a moon, with no color at all. */
const OFF: Light = {
  color: oklch(0.6, 0.012, 200),
  highlight: oklch(0.93, 0.006, 200),
  shade: oklch(0.36, 0.02, 230),
};
const read = (name: string) => {
  const at = getComputedStyle(document.documentElement)
    .getPropertyValue(`--color-${name}`)
    .trim();
  return lightOf(/^#[0-9a-f]{6}$/i.test(at) ? at : "#8a8f8c");
};
const dark = () => {
  const at = getComputedStyle(document.documentElement)
    .getPropertyValue("--color-background")
    .trim();
  return /^#[0-9a-f]{6}$/i.test(at) && parseInt(at.slice(3, 5), 16) < 110;
};
const plain = (name: string, or: string) => {
  const at = getComputedStyle(document.documentElement)
    .getPropertyValue(`--color-${name}`)
    .trim();
  return /^#[0-9a-f]{6}$/i.test(at) ? at : or;
};
const all = () => ({
  human: read("human"),
  agent: read("agent"),
  faint: OFF,
  stop: plain("destructive", "#e5484d"),
  /** The page is dark. */
  dark: dark(),
});

/** The two lights of a talk in the theme in use: its person's and its session's. */
export function useLights() {
  const [lights, setLights] = useState(all);
  useEffect(() => {
    const again = () => setLights(all());
    again();
    const watch = new MutationObserver(again);
    watch.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    });
    const system = matchMedia("(prefers-color-scheme: dark)");
    system.addEventListener("change", again);
    return () => {
      watch.disconnect();
      system.removeEventListener("change", again);
    };
  }, []);
  return lights;
}
