import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { talkOpen, talkState, trackOf, TRACK_EVERY } from "@zerolux/chat";
import type { Talk, TalkLeg, Talks } from "@zerolux/chat";
import SplitFlapText from "./bits/SplitFlapText";
import Strands from "./bits/Strands";
import { useLights } from "./talk-light";
import type { Light } from "./talk-light";
import type { TalkFigure } from "./talk-look";
import { useBorn } from "./talk-presence";

/** Something its session did while one talked: where it is in the conversation. */
export interface TalkStop {
  key: string;
  at: number;
  label: string;
  go?: () => void;
}

/** What a talk is at, whatever it is drawn as. */
type Phase = "speaks" | "hears" | "thinks" | "waits" | "asks" | "off";
function phaseOf(talk: Talk, working: boolean): Phase {
  if (talk.turn === "speaking") return "speaks";
  if (talk.turn === "hearing" && talkOpen(talk)) return "hears";
  if (talk.error || talk.turn === "lost") return "off";
  if (talk.turn === "opening" || talk.turn === "sending") return "thinks";
  if (talk.asks) return "asks";
  // Closed, one sees it is closed, also while it works.
  if (talk.muted) return "off";
  return working ? "thinks" : "waits";
}
const lightOfPhase = (
  phase: Phase,
  lights: { human: Light; agent: Light; faint: Light },
) =>
  phase === "off"
    ? lights.faint
    : phase === "speaks" || phase === "thinks"
      ? lights.agent
      : lights.human;

/** What is said now, or what the talk waits for. */
function tellsOf(talk: Talk) {
  if (talk.error) return { text: talk.error.message, tone: "error" } as const;
  if (talk.turn === "speaking" && talk.words)
    return { text: talk.words, tone: "said" } as const;
  if (talk.turn === "sending" && talk.words)
    return { text: talk.words, tone: "own" } as const;
  if (talk.turn === "hearing" && talkOpen(talk))
    return { text: "", tone: "state" } as const;
  return {
    text: talkState(talk),
    tone: talk.asks && talkOpen(talk) ? "asks" : "state",
  } as const;
}
const INK = {
  said: "var(--color-foreground)",
  own: "var(--color-human-foreground)",
  state: "var(--color-muted-foreground)",
  asks: "var(--color-attention)",
  error: "var(--color-destructive)",
};

const STYLE = `
.tf{position:relative;width:100%;font-family:var(--font-sans);color:var(--color-foreground)}
.tf p{margin:0}
.tf canvas{display:block}
.tf-art{position:relative;flex:none}
.tf-stop{position:absolute;inset:0;z-index:2;margin:0;padding:0;border:0;background:none;cursor:pointer;border-radius:inherit;outline:none}
.tf-stop:focus-visible{box-shadow:0 0 0 3px color-mix(in srgb,var(--color-ring) 50%,transparent)}
.tf-in{animation:tf-in .36s cubic-bezier(.22,1,.36,1) both}
@keyframes tf-in{from{opacity:0;transform:translateY(8px)}}
.tf-station{position:absolute;z-index:3;left:0;top:0;display:flex;flex-direction:column;align-items:center;margin:0;padding:0;border:0;background:none;color:var(--color-muted-foreground);font:400 12px/16px var(--font-sans);white-space:nowrap;outline:none;will-change:transform}
button.tf-station{cursor:pointer}
button.tf-station:hover span,button.tf-station:focus-visible span{color:var(--color-foreground);text-decoration:underline;text-underline-offset:3px}
@media (prefers-reduced-motion:reduce){.tf-in{animation:none}}
`;

const still = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Its box's size, as it changes. */
function useSize(box: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const at = box.current;
    if (!at) return;
    const read = () =>
      setSize((was) =>
        was.w === at.clientWidth && was.h === at.clientHeight
          ? was
          : { w: at.clientWidth, h: at.clientHeight },
      );
    read();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(read);
    watch.observe(at);
    return () => watch.disconnect();
  }, [box]);
  return size;
}

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
const css = (c: number[], a = 1) =>
  `rgba(${Math.round(c[0]!)},${Math.round(c[1]!)},${Math.round(c[2]!)},${a})`;
const near = (now: number, to: number, dt: number, speed: number) =>
  now + (to - now) * (1 - Math.exp(-dt * speed));

/** A drawing made anew at every frame while it is seen; twice a second where motion is not wanted. */
function useDrawing(
  canvas: RefObject<HTMLCanvasElement | null>,
  w: number,
  h: number,
  draw: (pen: CanvasRenderingContext2D, dt: number, t: number) => void,
) {
  const now = useRef(draw);
  now.current = draw;
  useEffect(() => {
    const at = canvas.current;
    const pen = at?.getContext("2d");
    if (!at || !pen || !w || !h) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    at.width = Math.round(w * ratio);
    at.height = Math.round(h * ratio);
    let last = 0;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paint = (time: number) => {
      const dt = last ? Math.min(0.1, (time - last) / 1000) : 1;
      last = time;
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, w, h);
      now.current(pen, still() ? 1 : dt, still() ? 0 : time / 1000);
      if (still()) timer = setTimeout(() => paint(performance.now()), 500);
      else frame = requestAnimationFrame(paint);
    };
    paint(performance.now());
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [canvas, w, h]);
}

interface Own {
  talk: Talk;
  talks: Talks;
  working: boolean;
}

/** A sentence whose words take their ink as they are said. */
function Line({
  talk,
  talks,
  size,
  center,
}: Own & { size: number; center?: boolean }) {
  const { text, tone } = tellsOf(talk);
  const box = useRef<HTMLParagraphElement>(null);
  const large = tone === "said" || tone === "own";
  useEffect(() => {
    if (tone !== "said") return;
    const all = [...box.current!.children] as HTMLElement[];
    const ends: number[] = [];
    let length = 0;
    for (const one of all) ends.push((length += one.textContent!.length));
    let frame = 0;
    const draw = () => {
      const at = still() ? length : talks.progress() * length;
      all.forEach((one, i) => {
        one.style.opacity = (ends[i - 1] ?? 0) <= at ? "1" : "0.45";
      });
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [text, tone, talks]);
  // A long sentence takes a smaller step of the scale, and the same room.
  const step = large ? (text.length > 84 ? size * 0.76 : size) : 16;
  return (
    <p
      ref={box}
      key={text || talk.turn}
      className="tf-in"
      style={{
        color: INK[tone],
        fontSize: step,
        lineHeight: large ? 1.26 : 1.5,
        letterSpacing: step > 30 ? "-0.014em" : undefined,
        textAlign: center ? "center" : "start",
        textWrap: "balance",
        minHeight: "1.26em",
      }}
    >
      {tone === "said"
        ? text.split(/(?<=\s)/).map((word, i) => (
            <span key={i} style={{ transition: "opacity .15s" }}>
              {word}
            </span>
          ))
        : text || " "}
    </p>
  );
}

/** What the session does, while neither speaks. */
function Doing({ talk, doing }: { talk: Talk; doing?: string }) {
  if (!doing || talk.asks || talk.error || talk.turn !== "listening")
    return null;
  return (
    <p
      className="tf-in"
      style={{
        color: "var(--color-faint)",
        fontSize: 15,
        lineHeight: "24px",
        maxWidth: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {doing}
    </p>
  );
}

/* ---------- glass: the light kept in a sphere ---------- */
function Glass({ talk, talks, working, size }: Own & { size: number }) {
  const lights = useLights();
  const phase = phaseOf(talk, working);
  const { color, highlight, shade } = lightOfPhase(phase, lights);
  const voiced = phase === "speaks" || phase === "hears";
  return (
    <div style={{ width: size, height: size }}>
      <Strands
        glass
        glassSize={1.12}
        colors={
          lights.dark
            ? [shade, color, highlight]
            : [shade, color, phase === "off" ? "#9aa3a0" : highlight]
        }
        count={phase === "off" ? 1 : 3}
        lightMode={!lights.dark}
        amplitude={phase === "off" ? 0.2 : phase === "waits" ? 0.75 : 1.25}
        thickness={phase === "off" ? 0.5 : 1}
        glow={0.7}
        dispersion={0.5}
        speed={phase === "off" ? 0 : phase === "thinks" ? 1.5 : 0.8}
        energy={phase === "thinks" ? 0.6 : voiced ? 0.25 : 0.2}
        level={voiced ? talks.level : undefined}
        interactive={false}
        clickPulse={false}
        intro={false}
      />
    </div>
  );
}

/* ---------- board: the flaps of a station, turned as the words are said ---------- */
/** The sentence on lines of a board, no word cut where it can be helped. */
function onBoard(text: string, columns: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= columns) line = next;
    else {
      if (line) lines.push(line);
      line = word;
      while (line.length > columns) {
        lines.push(line.slice(0, columns));
        line = line.slice(columns);
      }
    }
  }
  return [...lines, line];
}
/** Read by who listens to the screen, and not seen. */
const UNSEEN: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
};
const GAP = 2;
const TILE = "#1a201e";
/** A flap, in parts of its letter. */
const WIDE = 0.68;
const HIGH = 1.28;
function Board({
  talk,
  talks,
  working,
  doing,
  font,
  rows,
}: Own & { doing?: string; font: number; rows: number }) {
  const box = useRef<HTMLDivElement>(null);
  const { w } = useSize(box);
  const lights = useLights();
  const phase = phaseOf(talk, working);
  const { text, tone } = tellsOf(talk);
  const cell = font * WIDE + GAP;
  const columns = Math.max(10, Math.floor((w - 24 + GAP) / cell));
  const [said, setSaid] = useState(0);
  const [loud, setLoud] = useState(0);
  useEffect(() => {
    setSaid(0);
    if (phase !== "speaks") return;
    const timer = setInterval(
      () => setSaid(still() ? text.length : talks.progress() * text.length),
      50,
    );
    return () => clearInterval(timer);
  }, [phase, text, talks]);
  useEffect(() => {
    setLoud(0);
    if (phase !== "hears") return;
    let high = 0;
    const timer = setInterval(() => {
      high = Math.max(talks.level(), high * 0.72);
      setLoud(high);
    }, 110);
    return () => clearInterval(timer);
  }, [phase, talks]);
  const lines = useMemo(() => {
    if (phase === "hears") return [];
    const all = onBoard(text, columns);
    if (doing && phase === "thinks" && talk.turn === "listening")
      all.push(doing.slice(0, columns));
    return all;
  }, [text, columns, doing, phase, talk.turn]);
  // A word is turned whole, as it begins to be said.
  let left =
    tone !== "said"
      ? Infinity
      : text.indexOf(" ", Math.floor(said)) < 0
        ? Infinity
        : text.indexOf(" ", Math.floor(said));
  const shown = lines.map((line) => {
    const cut = line.slice(0, Math.max(0, left));
    left -= line.length + 1;
    return cut;
  });
  // More lines than the board has: a page at a time, so that what is read stands still.
  const last = shown.findLastIndex((line) => line.trim());
  const from = Math.floor(Math.max(0, last) / rows) * rows;
  const view = Array.from({ length: rows }, (_, i) => shown[from + i] ?? "");
  const light = lightOfPhase(phase, lights);
  const color =
    tone === "error"
      ? "#ff8a8f"
      : tone === "own" || phase === "hears" || phase === "asks"
        ? light.highlight
        : phase === "off"
          ? "#8d9893"
          : tone === "said"
            ? light.highlight
            : "#b9c4be";
  return (
    <div
      ref={box}
      style={{
        boxSizing: "border-box",
        width: "100%",
        padding: 12,
        borderRadius: 14,
        background: "#0c100f",
        boxShadow: lights.dark
          ? "inset 0 0 0 1px rgba(255,255,255,.07)"
          : "0 10px 28px -14px rgba(12,16,15,.5)",
      }}
    >
      <span style={UNSEEN}>{text}</span>
      <div
        aria-hidden
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: GAP + 1,
          minHeight: rows * (font * HIGH + GAP + 1) - GAP - 1,
        }}
      >
        {w > 0 &&
          view.map((line, i) =>
            phase === "hears" && i === rows - 1 ? (
              // One's own voice turns its flaps to their lit side.
              <div key="voice" style={{ display: "flex", gap: GAP }}>
                {Array.from({ length: columns }, (_, n) => (
                  <i
                    key={n}
                    style={{
                      width: font * WIDE,
                      height: font * HIGH,
                      borderRadius: 3,
                      background:
                        n < Math.round(loud * columns) ? light.color : TILE,
                      boxShadow: "inset 0 -1px 0 rgba(0,0,0,.35)",
                      transition: "background-color .07s linear",
                    }}
                  />
                ))}
              </div>
            ) : (
              <SplitFlapText
                key={`${i}-${columns}`}
                text={line}
                padTo={columns}
                words={[]}
                fontSize={font}
                gap={GAP}
                tileRadius={3}
                tileColor={TILE}
                textColor={color}
                flipDuration={0.07}
                flipsPerChar={1}
                stagger={0.006}
                charset="abcdefghilmnoprstuvz"
                depth={0.35}
                loop={false}
                intro={false}
              />
            ),
          )}
      </div>
    </div>
  );
}

/* ---------- words: a voice is the weight of its words ---------- */
const LIGHT = 300;
const SAID = 500;
const LOUD = 760;
function Type({ talk, talks, size }: Own & { size: number }) {
  const { text, tone } = tellsOf(talk);
  const box = useRef<HTMLParagraphElement>(null);
  const large = tone === "said" || tone === "own";
  const step = large
    ? text.length > 84
      ? size * 0.72
      : text.length > 48
        ? size * 0.86
        : size
    : Math.max(20, size * 0.5);
  useLayoutEffect(() => {
    if (tone !== "said") return;
    const at = box.current!;
    const all = [...at.querySelectorAll<HTMLElement>("[data-word]")];
    const pen = document.createElement("canvas").getContext("2d");
    const family = getComputedStyle(at).fontFamily;
    // How wide each word is, light, said and loud: a heavier word keeps its own place.
    const wide = (weight: number, word: string) => {
      if (!pen) return 0;
      pen.font = `${weight} ${step}px ${family}`;
      return pen.measureText(word).width;
    };
    const ends: number[] = [];
    let length = 0;
    const words = all.map((one) => {
      const word = one.textContent!;
      ends.push((length += word.length + 1));
      return {
        one,
        letters: word.length,
        at: LIGHT,
        widths: [wide(LIGHT, word), wide(SAID, word), wide(LOUD, word)],
      };
    });
    let frame = 0;
    let last = 0;
    let high = 0;
    const draw = (time: number) => {
      const dt = last ? Math.min(0.1, (time - last) / 1000) : 1;
      last = time;
      const now = still() ? length : talks.progress() * length;
      high = near(high, talks.level(), dt, talks.level() > high ? 26 : 9);
      words.forEach((word, i) => {
        const begins = (ends[i - 1] ?? 0) <= now;
        const over = ends[i]! <= now;
        const to = !begins ? LIGHT : over ? SAID : 420 + (LOUD - 420) * high;
        word.at = near(word.at, to, dt, 16);
        const [light, said, loud] = word.widths as [number, number, number];
        const width =
          word.at < SAID
            ? light + ((said - light) * (word.at - LIGHT)) / (SAID - LIGHT)
            : said + ((loud - said) * (word.at - SAID)) / (LOUD - SAID);
        word.one.style.fontVariationSettings = `"wght" ${word.at.toFixed(0)}`;
        word.one.style.letterSpacing = `${((said - width) / word.letters).toFixed(3)}px`;
        word.one.style.opacity = begins ? "1" : "0.42";
      });
      frame = requestAnimationFrame(draw);
    };
    draw(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [text, tone, step, talks]);
  return (
    <p
      ref={box}
      key={text || talk.turn}
      className="tf-in"
      style={{
        color: INK[tone],
        fontSize: step,
        fontWeight: large ? SAID : 400,
        lineHeight: large ? 1.14 : 1.3,
        letterSpacing: large && tone !== "said" ? "-0.01em" : undefined,
        textWrap: "pretty",
        minHeight: "1.14em",
      }}
    >
      {tone === "said"
        ? text.split(" ").map((word, i) => (
            <span key={i}>
              {i ? " " : ""}
              <span
                data-word
                style={{ display: "inline-block", transition: "opacity .15s" }}
              >
                {word}
              </span>
            </span>
          ))
        : text || " "}
    </p>
  );
}
/** One string, as long as its place: it trembles with the voice, and is cut while it hears none. */
function Wire({ talk, talks, working, height }: Own & { height: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w } = useSize(box);
  const lights = useLights();
  const phase = phaseOf(talk, working);
  const ink = useRef<number[]>(null);
  const at = useRef({ high: 0, gap: 0, runs: 0 });
  useDrawing(canvas, w, height, (pen, dt, t) => {
    const to = rgb(lightOfPhase(phase, lights).color);
    ink.current = (ink.current ?? to).map((v, i) => near(v, to[i]!, dt, 6));
    const own = at.current;
    const voiced = phase === "speaks" || phase === "hears";
    own.high = near(own.high, voiced ? talks.level() : 0, dt, 14);
    own.gap = near(own.gap, phase === "off" ? 1 : 0, dt, 10);
    own.runs = near(own.runs, phase === "thinks" ? 1 : 0, dt, 6);
    const mid = height / 2;
    const tall = mid - 3;
    const fast = phase === "hears" ? 1.5 : 1;
    const y = (x: number) => {
      const u = x / w;
      const hold = Math.sin(Math.PI * u) ** 0.8;
      const wave =
        Math.sin(u * 21 * fast - t * 11) * 0.55 +
        Math.sin(u * 34 * fast + t * 8.3) * 0.3 +
        Math.sin(u * 9 - t * 5.1) * 0.35;
      // While it works one bend runs along it, from one end to the other.
      const head = ((t * 0.55) % 1.3) - 0.15;
      const run = Math.exp(-(((u - head) / 0.035) ** 2)) * own.runs;
      return mid + tall * (wave * hold * own.high - run * 0.8);
    };
    pen.strokeStyle = css(ink.current);
    pen.lineWidth = 2.5;
    pen.lineCap = "round";
    pen.lineJoin = "round";
    const cut = own.gap * 14;
    for (const [from, end] of [
      [1.5, w / 2 - cut],
      [w / 2 + cut, w - 1.5],
    ] as const) {
      pen.beginPath();
      for (let x = from; x < end; x += 3) pen.lineTo(x, y(x));
      pen.lineTo(end, y(end));
      pen.stroke();
    }
  });
  return (
    <div ref={box} style={{ flex: 1, minWidth: 0, height }}>
      <canvas ref={canvas} aria-hidden style={{ width: "100%", height }} />
    </div>
  );
}

/** Nobody speaking for a moment is not a turn: the line goes on where it was. */
function turnsOf(legs: readonly TalkLeg[], now: number) {
  const out: TalkLeg[] = [];
  for (const leg of legs) {
    const last = out.at(-1);
    const end = leg.to ?? now;
    if (last && leg.kind === "quiet" && end - leg.from < 1400) {
      out[out.length - 1] = { ...last, to: leg.to };
      if (last.kind === "voice") out[out.length - 1]!.to = last.to ?? leg.from;
      if (last.who !== leg.who || last.kind === "voice")
        out.push({ ...leg, who: last.who, kind: "quiet" });
      continue;
    }
    out.push(leg);
  }
  return out;
}

/* ---------- track: the whole talk on two lines, and what was done as its stations ---------- */
const TURN = 15;
function Track({
  talk,
  talks,
  working,
  stops,
  name,
  height,
}: Own & { stops?: TalkStop[]; name: string; height: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const places = useRef<HTMLDivElement>(null);
  const { w } = useSize(box);
  const lights = useLights();
  const track = trackOf(talks);
  useEffect(() => track.works(working), [track, working]);
  const scale = useRef(0);
  const high = useRef(0);
  const phase = phaseOf(talk, working);
  const lanes = { human: height * 0.26, agent: height * 0.64 };
  const swell = height * 0.19;
  const start = 92;
  const since = track.legs[0]?.from ?? 0;
  const seen = (stops ?? []).filter((one) => one.at >= since - 500);
  const ends = 14;
  useDrawing(canvas, w, height, (pen, dt) => {
    const now = Date.now();
    const legs = turnsOf(track.legs, now);
    const room = w - start - ends;
    const first = legs[0]?.from ?? now;
    // All of it, for as long as it can be told apart; then its end.
    const fits = Math.min(
      0.06,
      Math.max(0.005, room / Math.max(1, now - first)),
    );
    scale.current = scale.current ? near(scale.current, fits, dt, 5) : fits;
    const x = (time: number) => w - ends - (now - time) * scale.current;
    const line = (who: "human" | "agent") =>
      phase === "off" ? lights.faint.color : lights[who].color;
    pen.lineCap = "round";
    pen.lineJoin = "round";
    // The two lines are there from end to end, and what was said runs on them.
    pen.strokeStyle = lights.dark
      ? "rgba(231,237,233,.14)"
      : "rgba(20,28,25,.12)";
    pen.lineWidth = 2;
    for (const y of [lanes.human, lanes.agent]) {
      pen.beginPath();
      pen.moveTo(start, y);
      pen.lineTo(w, y);
      pen.stroke();
    }
    pen.save();
    pen.beginPath();
    pen.rect(start - 2, 0, w, height);
    pen.clip();
    high.current = near(high.current, talks.level(), dt, 18);
    legs.forEach((leg, i) => {
      const a = x(leg.from);
      const b = x(leg.to ?? now);
      if (b < start - 40) return;
      const before = legs[i - 1];
      const y = lanes[leg.who];
      const moved = before && before.who !== leg.who;
      const from = moved ? a + TURN : a;
      const color = lights[leg.who].color;
      pen.strokeStyle = color;
      pen.fillStyle = color;
      pen.lineWidth = 4;
      pen.setLineDash([]);
      if (moved) {
        // The points: the turn goes from one line to the other.
        const was = lanes[before.who];
        pen.beginPath();
        pen.moveTo(a - TURN, was);
        pen.bezierCurveTo(a, was, a, y, a + TURN, y);
        pen.stroke();
      }
      const after = legs[i + 1];
      const end = after && after.who !== leg.who ? b - TURN : b;
      if (end <= from) return;
      if (leg.kind === "work") pen.setLineDash([0.1, 9]);
      pen.beginPath();
      pen.moveTo(from, y);
      pen.lineTo(end, y);
      pen.stroke();
      pen.setLineDash([]);
      if (leg.kind !== "voice") return;
      // A voice swells its line as loud as it is.
      const step = Math.max(1, Math.floor(3 / (TRACK_EVERY * scale.current)));
      const tops: [number, number][] = [];
      for (let n = 0; n < leg.levels.length; n += step) {
        let loud = 0;
        for (let m = n; m < Math.min(n + step, leg.levels.length); m++)
          loud = Math.max(loud, leg.levels[m]!);
        const at = x(leg.from + n * TRACK_EVERY);
        if (at > from && at < end) tops.push([at, 2 + loud * swell]);
      }
      if (!tops.length) return;
      pen.beginPath();
      pen.moveTo(from, y - 2);
      for (const [at, tall] of tops) pen.lineTo(at, y - tall);
      pen.lineTo(end, y - 2);
      pen.lineTo(end, y + 2);
      for (const [at, tall] of tops.reverse()) pen.lineTo(at, y + tall);
      pen.closePath();
      pen.fill();
    });
    pen.restore();
    // Who has the turn now.
    const leg = legs.at(-1);
    const y = lanes[leg?.who ?? "human"];
    const loud = phase === "speaks" || phase === "hears" ? high.current : 0;
    pen.fillStyle = lights.dark ? "#141917" : "#ffffff";
    pen.strokeStyle = line(leg?.who ?? "human");
    pen.lineWidth = 4;
    pen.beginPath();
    pen.arc(w - ends, y, 7 + loud * 4, 0, Math.PI * 2);
    pen.fill();
    pen.stroke();
    // The stations follow the time they were at; two too near are one.
    let edge = Infinity;
    for (const at of [
      ...(places.current?.children ?? []),
    ].reverse() as HTMLElement[]) {
      const where = x(Number(at.dataset.time));
      const half = at.offsetWidth / 2;
      const hidden = where - half < start - 8 || where + half > edge - 12;
      const right = Math.min(where, w - half);
      at.style.transform = `translate(${right - half}px, ${lanes.agent - 6}px)`;
      at.style.visibility = hidden ? "hidden" : "visible";
      if (!hidden) edge = right - half;
    }
  });
  const label: CSSProperties = {
    position: "absolute",
    left: 0,
    width: start - 12,
    fontSize: 13,
    lineHeight: "16px",
    color: "var(--color-muted-foreground)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  };
  return (
    <div ref={box} style={{ position: "relative", width: "100%", height }}>
      <canvas ref={canvas} aria-hidden style={{ width: "100%", height }} />
      <span style={{ ...label, top: lanes.human - 8 }}>You</span>
      <span style={{ ...label, top: lanes.agent - 8 }}>{name}</span>
      <div ref={places}>
        {seen.map((one) => {
          const inside = (
            <>
              <i
                aria-hidden
                style={{
                  boxSizing: "border-box",
                  width: 12,
                  height: 12,
                  borderRadius: 6,
                  border: `3px solid ${lights.agent.color}`,
                  background: "var(--color-background)",
                }}
              />
              <span style={{ marginTop: Math.max(6, swell - 2) }}>
                {one.label}
              </span>
            </>
          );
          return one.go ? (
            <button
              key={one.key}
              type="button"
              className="tf-station"
              data-time={one.at}
              title={`Show ${one.label}`}
              onClick={one.go}
            >
              {inside}
            </button>
          ) : (
            <div key={one.key} className="tf-station" data-time={one.at}>
              {inside}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- signal: a lamp of points that draws what the talk is at ---------- */
/** A glyph as points: how much of each the font's own shape covers. */
const glyphs = new Map<string, Float32Array>();
function glyph(text: string, n: number, family: string) {
  const key = `${text}/${n}/${family}`;
  const kept = glyphs.get(key);
  if (kept) return kept;
  const k = 8;
  const at = document.createElement("canvas");
  at.width = at.height = n * k;
  const pen = at.getContext("2d", { willReadFrequently: true });
  const out = new Float32Array(n * n);
  if (!pen) return out;
  const size = n * k * (text.length > 1 ? 0.6 : 0.78);
  pen.font = `700 ${size}px ${family}`;
  pen.textAlign = "center";
  pen.textBaseline = "alphabetic";
  const box = pen.measureText(text);
  const tall = box.actualBoundingBoxAscent - box.actualBoundingBoxDescent;
  pen.fillText(text, (n * k) / 2, (n * k + tall) / 2);
  const points = pen.getImageData(0, 0, n * k, n * k).data;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let sum = 0;
      for (let j = 0; j < k; j++)
        for (let i = 0; i < k; i++)
          sum += points[((y * k + j) * n * k + x * k + i) * 4 + 3]!;
      out[y * n + x] = sum / (k * k * 255);
    }
  glyphs.set(key, out);
  return out;
}
const POINTS = 19;
function Signal({ talk, talks, working, size }: Own & { size: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const lights = useLights();
  const phase = phaseOf(talk, working);
  const lit = useRef(new Float32Array(POINTS * POINTS));
  const ink = useRef<number[]>(null);
  const heard = useRef<{ bars: number[]; when: number; high: number }>({
    bars: Array(8).fill(0),
    when: 0,
    high: 0,
  });
  const sign =
    talk.preparing !== undefined
      ? `${Math.min(99, talk.preparing)}`
      : talk.error
        ? "!"
        : phase === "asks"
          ? "?"
          : undefined;
  useDrawing(canvas, size, size, (pen, dt, t) => {
    const to = rgb(
      talk.error
        ? lights.stop
        : phase === "off"
          ? "#d7deda"
          : lightOfPhase(phase, lights).color,
    );
    ink.current = (ink.current ?? to).map((v, i) => near(v, to[i]!, dt, 7));
    const own = heard.current;
    const now = performance.now();
    own.high = near(own.high, talks.level(), dt, 16);
    if (now - own.when > 70) {
      own.when = now;
      own.bars.unshift(talks.level());
      own.bars.length = 8;
    }
    const letter =
      sign && glyph(sign, POINTS, getComputedStyle(canvas.current!).fontFamily);
    const half = (POINTS - 1) / 2;
    const cell = size / (POINTS + 1.4);
    const edge = (size - cell * (POINTS - 1)) / 2;
    const soft = (d: number) => Math.min(1, Math.max(0, 0.5 - d * 6));
    for (let j = 0; j < POINTS; j++)
      for (let i = 0; i < POINTS; i++) {
        const u = (i - half) / half;
        const v = (j - half) / half;
        const r = Math.hypot(u, v);
        if (r > 1.03) continue;
        let on = 0;
        if (letter) on = letter[j * POINTS + i]!;
        else if (phase === "waits")
          // Upright, the way is clear: one can speak.
          on = soft(Math.max(Math.abs(u) - 0.07, Math.abs(v) - 0.5));
        else if (phase === "off")
          // Level, it is closed.
          on = soft(Math.max(Math.abs(v) - 0.07, Math.abs(u) - 0.5));
        else if (phase === "hears") {
          // One's own voice: now in the middle, and a moment ago beside it.
          const bar = Math.abs(i - half);
          on =
            bar % 2 === 0
              ? soft(Math.abs(v) - 0.05 - own.bars[bar / 2]! * 0.72)
              : 0;
        } else if (phase === "thinks") {
          const turn =
            (((Math.atan2(v, u) / Math.PI / 2 - t * 0.85) % 1) + 1) % 1;
          on = soft(Math.abs(r - 0.56) - 0.1) * (0.14 + 0.86 * turn ** 2.2);
        } else {
          // Its voice comes out from the middle.
          const ring = ((t * 1.5) % 1) * 0.9 + 0.2;
          on = Math.max(
            soft(r - 0.16 - own.high * 0.42),
            soft(Math.abs(r - ring) - 0.06) * (1.1 - ring) * own.high * 1.3,
          );
        }
        const n = j * POINTS + i;
        const value = (lit.current[n] = near(
          lit.current[n]!,
          Math.min(1, on),
          dt,
          phase === "speaks" || phase === "hears" ? 24 : 12,
        ));
        const x = edge + i * cell;
        const y = edge + j * cell;
        pen.beginPath();
        pen.arc(x, y, cell * (0.15 + 0.29 * value), 0, Math.PI * 2);
        pen.fillStyle =
          value < 0.03
            ? "rgba(255,255,255,.13)"
            : css(
                ink.current.map(
                  (c) => 46 + (c - 46) * Math.min(1, value * 1.6),
                ),
              );
        pen.fill();
      }
  });
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: "#0c100f",
        boxShadow: lights.dark
          ? "inset 0 0 0 1px rgba(255,255,255,.09)"
          : "0 10px 28px -14px rgba(12,16,15,.55)",
      }}
    >
      <canvas ref={canvas} aria-hidden style={{ width: size, height: size }} />
    </div>
  );
}

/** What is drawn, pressed while it reads to stop it. */
function Art({
  talk,
  talks,
  born,
  grow,
  children,
}: {
  talk: Talk;
  talks: Talks;
  /** It comes from what was pressed to talk. */
  born?: boolean;
  grow?: boolean;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useBorn(box, !!born);
  return (
    <div
      ref={box}
      data-talk-light
      className={born ? "tf-art" : "tf-art tf-in"}
      style={{
        borderRadius: born ? "50%" : 14,
        ...(grow ? { flex: "1 1 auto", width: "100%", minWidth: 0 } : {}),
      }}
    >
      {children}
      {talk.turn === "speaking" && (
        <button
          type="button"
          className="tf-stop"
          aria-label="Stop reading"
          title="Stop reading  Esc"
          onClick={talks.skip}
        />
      )}
    </div>
  );
}

const column = (gap: number, center?: boolean): CSSProperties => ({
  display: "flex",
  flexDirection: "column",
  alignItems: center ? "center" : "stretch",
  gap,
});

/**
 * A talk drawn as something other than a sphere, with its words: each in its own composition.
 * `acts` is what one does with it, `help` what one can do about what it says, `aside` what
 * cannot be heard.
 */
export function Figure({
  kind,
  place,
  narrow,
  tall = 600,
  talk,
  talks,
  working,
  doing,
  stops,
  name,
  acts,
  help,
  aside,
}: {
  kind: Exclude<TalkFigure, "orb">;
  place: "dock" | "stage";
  /** A phone, or a window as narrow. */
  narrow?: boolean;
  /** The room there is, for a scene. */
  tall?: number;
  talk: Talk;
  talks: Talks;
  working: boolean;
  doing?: string;
  stops?: TalkStop[];
  /** Whom one talks with. */
  name: string;
  acts?: ReactNode;
  help?: ReactNode;
  aside?: ReactNode;
}) {
  const own = { talk, talks, working };
  const stage = place === "stage";
  const beside = aside && (
    <div
      className="tf-in"
      style={{ minHeight: 0, width: "100%", maxWidth: 640, overflowY: "auto" }}
    >
      {aside}
    </div>
  );
  const body = () => {
    switch (kind) {
      case "glass": {
        const size = stage
          ? Math.round(
              aside
                ? Math.min(168, Math.max(72, tall * 0.24))
                : Math.min(288, Math.max(104, tall - 190)),
            )
          : narrow
            ? 120
            : 136;
        return stage ? (
          <div style={column(aside ? 20 : 32, true)}>
            <Art talk={talk} talks={talks} born>
              <Glass {...own} size={size} />
            </Art>
            <div style={{ ...column(8, true), maxWidth: 736 }}>
              <Line {...own} size={narrow ? 31 : 38} center />
              <Doing talk={talk} doing={doing} />
              {help}
            </div>
            {beside}
          </div>
        ) : (
          <div style={column(16, true)}>
            <div style={{ ...column(4, true), maxWidth: 544 }}>
              <Line {...own} size={narrow ? 23 : 26} center />
              {help}
            </div>
            <div style={{ display: "flex", alignItems: "center" }}>
              <Art talk={talk} talks={talks} born>
                <Glass {...own} size={size} />
              </Art>
            </div>
            {acts}
          </div>
        );
      }
      case "board": {
        const font = stage ? (narrow ? 22 : 40) : narrow ? 18 : 26;
        return (
          <div style={{ ...column(stage ? 20 : 12), width: "100%" }}>
            <Art talk={talk} talks={talks} grow>
              <Board
                {...own}
                doing={doing}
                font={font}
                rows={stage ? (aside ? 3 : narrow ? 5 : 4) : narrow ? 3 : 2}
              />
            </Art>
            {help && <div style={{ alignSelf: "center" }}>{help}</div>}
            {beside && (
              <div
                style={{
                  alignSelf: "center",
                  width: "100%",
                  maxWidth: 640,
                  minHeight: 0,
                }}
              >
                {beside}
              </div>
            )}
            {acts && <div style={{ alignSelf: "center" }}>{acts}</div>}
          </div>
        );
      }
      case "words": {
        const size = stage
          ? narrow
            ? 42
            : Math.min(68, Math.max(40, tall * 0.13))
          : narrow
            ? 30
            : 40;
        return (
          <div
            style={{
              ...column(stage ? (narrow ? 20 : 28) : 12),
              width: "100%",
            }}
          >
            <div style={column(6)}>
              <Type {...own} size={aside ? size * 0.72 : size} />
              <Doing talk={talk} doing={doing} />
              {help && (
                <div style={{ alignSelf: "flex-start", marginLeft: -12 }}>
                  {help}
                </div>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
              <Art talk={talk} talks={talks} grow>
                <Wire {...own} height={stage ? 72 : 48} />
              </Art>
              {acts}
            </div>
            {beside}
          </div>
        );
      }
      case "track": {
        const words = (
          <div style={{ ...column(6), minWidth: 0, flex: 1 }}>
            <Line
              {...own}
              size={
                stage
                  ? narrow
                    ? aside
                      ? 24
                      : 31
                    : aside
                      ? 30
                      : 44
                  : narrow
                    ? 23
                    : 26
              }
            />
            <Doing talk={talk} doing={doing} />
            {help && (
              <div style={{ alignSelf: "flex-start", marginLeft: -12 }}>
                {help}
              </div>
            )}
          </div>
        );
        return (
          <div
            style={{ ...column(stage ? (aside ? 12 : 28) : 8), width: "100%" }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "flex-end",
                gap: 24,
                minHeight: stage ? (aside ? 76 : 112) : narrow ? 60 : 44,
              }}
            >
              {words}
              {acts}
            </div>
            <Art talk={talk} talks={talks} grow>
              <Track
                {...own}
                stops={stops}
                name={name}
                height={stage ? (aside ? 120 : narrow ? 148 : 168) : 112}
              />
            </Art>
            {beside}
          </div>
        );
      }
      case "signal": {
        const size = stage
          ? Math.round(
              narrow
                ? aside
                  ? Math.min(140, tall * 0.24)
                  : Math.min(248, Math.max(104, tall - 210))
                : Math.min(aside ? 200 : 304, Math.max(104, tall - 120)),
            )
          : narrow
            ? 88
            : 112;
        const words = (
          <div
            style={{
              ...column(8, stage && narrow),
              flex: stage && narrow ? undefined : 1,
              minWidth: 0,
              justifyContent: "center",
            }}
          >
            <Line
              {...own}
              size={stage ? (narrow ? 31 : 40) : narrow ? 22 : 26}
              center={stage && narrow}
            />
            <Doing talk={talk} doing={doing} />
            {help && (
              <div
                style={
                  stage && narrow
                    ? { alignSelf: "center" }
                    : { alignSelf: "flex-start", marginLeft: -12 }
                }
              >
                {help}
              </div>
            )}
            {stage && !narrow && beside}
          </div>
        );
        return (
          <div style={{ ...column(20, stage && narrow), width: "100%" }}>
            <div
              style={{
                display: "flex",
                flexDirection: stage && narrow ? "column" : "row",
                alignItems: "center",
                gap: stage ? (narrow ? 32 : 48) : 20,
                width: "100%",
              }}
            >
              <Art talk={talk} talks={talks} born>
                <Signal {...own} size={size} />
              </Art>
              {words}
              {acts}
            </div>
            {stage && narrow && beside}
          </div>
        );
      }
    }
  };
  return (
    <div className="tf" data-figure={kind}>
      <style href="talk-figures" precedence="default">
        {STYLE}
      </style>
      {body()}
    </div>
  );
}
