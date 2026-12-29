import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  HeadsetIcon,
  PauseIcon,
  PlayIcon,
  PowerIcon,
  SkipForwardIcon,
  XIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  prepared,
  preparingText,
  standardVoiceLabel,
  voiceLineStatus,
  voiceQueueKindLabels,
} from "@zerolux/chat";
import type {
  Chat,
  Perform,
  VoiceLine,
  VoiceLineState,
  VoiceQueueItem,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { ApprovalCard } from "./ApprovalCard";
import { useDesktopVoice, useHostKeys } from "./desktop-voice";
import type { PillView } from "./desktop-voice";
import { holdKeys, holdLabel, holds, letGo } from "./voice-keys";
import { LG, useMedia } from "./media";
import { useReducedMotion } from "./motion";
import { useLine, useLineLevel, useLineState } from "./voice-line";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export const lights = {
  human: "bg-human",
  agent: "bg-agent",
  destructive: "bg-destructive",
  faint: "bg-faint",
};

/** How loud the microphone hears, while it listens: the line's, or `level`. */
export function Level({ level: own }: { level?: () => number }) {
  const line = useLineLevel();
  const level = own ?? line;
  const still = useReducedMotion();
  const bars = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    // Keep the signal visible without moving the bars.
    if (still) {
      const read = () => {
        const at = level();
        bars.current?.childNodes.forEach((bar, i) => {
          const { style } = bar as HTMLElement;
          style.height = "8px";
          style.opacity = i < Math.round(at * 5) ? "1" : "0.35";
        });
      };
      read();
      const timer = setInterval(read, 300);
      return () => clearInterval(timer);
    }
    bars.current?.childNodes.forEach((bar) => {
      (bar as HTMLElement).style.opacity = "";
    });
    let frame = requestAnimationFrame(function draw() {
      const at = level();
      bars.current?.childNodes.forEach((bar, i) => {
        (bar as HTMLElement).style.height =
          `${Math.max(3, at * 16 * (1 - Math.abs(i - 2) * 0.2))}px`;
      });
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [level, still]);
  return (
    <span ref={bars} aria-hidden className="flex h-4 items-center gap-0.5">
      {[0, 1, 2, 3, 4].map((i) => (
        <i key={i} className="h-1 w-[3px] rounded-full bg-human" />
      ))}
    </span>
  );
}

/** Who speaks in a queue's item and in which session: its agent and its title. */
function QueueWho({ line, item }: { line: VoiceLine; item: VoiceQueueItem }) {
  const session = line.session(item.record);
  return (
    <>
      <span
        data-who
        className="shrink-0 font-mono text-xs text-agent-foreground"
      >
        {session?.agent ?? session?.label}
      </span>
      {session?.agent && (
        <span
          data-title
          className="max-w-32 shrink-0 truncate text-xs text-muted-foreground"
        >
          {session.title || "Untitled session"}
        </span>
      )}
    </>
  );
}

/** The session words go to, or the one speaking. */
export function Target({
  label,
  tone,
}: {
  label: string;
  tone: "agent" | "human";
}) {
  const [agent, ...title] = label.split(" · ");
  return (
    <span
      data-target
      className="inline-flex max-w-40 shrink-0 items-center gap-1.5 truncate rounded-full bg-accent px-2 py-0.5 text-xs"
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          tone === "agent" ? "bg-agent" : "bg-human",
        )}
      />
      <span className="truncate font-mono text-agent-foreground">{agent}</span>
      {title.length > 0 && (
        <span className="truncate text-muted-foreground">
          {title.join(" · ")}
        </span>
      )}
    </span>
  );
}

/**
 * The line's keys, wherever the page has focus: the hold key talks while held and turns
 * hands-free on or off when tapped twice; Esc silences what reads or listens, not the work.
 */
function useVoiceKeys(line: VoiceLine | undefined) {
  const keys = holdKeys.use();
  // The desktop holds the key for every app: the page leaves it to the desktop.
  const global = useHostKeys().held === keys;
  useEffect(() => {
    if (!line) return;
    let holding = false;
    const down = (event: KeyboardEvent) => {
      if (!global && holds(keys, event)) {
        event.preventDefault();
        if (event.repeat || holding) return;
        holding = true;
        line.press();
        return;
      }
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const { reading, phase, queue } = line.getSnapshot();
      if (!reading && phase === "idle" && !queue.current) return;
      // The voice stops; the session's own Esc, which interrupts its work, does not run.
      event.preventDefault();
      line.silence();
    };
    const up = (event: KeyboardEvent) => {
      if (!holding || !letGo(keys, event)) return;
      event.preventDefault();
      holding = false;
      line.release();
    };
    const away = () => {
      if (!holding) return;
      holding = false;
      line.release();
    };
    addEventListener("keydown", down, true);
    addEventListener("keyup", up, true);
    addEventListener("blur", away);
    return () => {
      removeEventListener("keydown", down, true);
      removeEventListener("keyup", up, true);
      removeEventListener("blur", away);
    };
  }, [line, keys, global]);
}

/**
 * What the line's row shows now, the same in the window and in the desktop's pill: what it
 * does, its words or how far the voice it waits for is prepared, and where they go or who
 * speaks.
 */
function lineRow(line: VoiceLine, state: VoiceLineState) {
  const { queue, reading, heard, error } = state;
  const shown = voiceLineStatus(state);
  const listening = shown.live;
  const preparing =
    !state.sending && reading?.preparing
      ? prepared(reading.preparing)
      : undefined;
  const text = state.sending
    ? state.sending.text
    : preparing !== undefined
      ? standardVoiceLabel
      : reading
        ? queue.current?.key === reading.key
          ? queue.current.about
          : reading.text
        : error
          ? error.message
          : heard && !listening
            ? heard.text
            : undefined;
  const to = state.sending
    ? state.sending.to
    : reading
      ? undefined
      : listening || !heard
        ? state.target
        : heard.to;
  const speaker = reading && line.label(reading.session);
  const target: { label: string; tone: "agent" | "human" } | undefined = reading
    ? speaker
      ? { label: speaker, tone: "agent" }
      : undefined
    : to && {
        label: line.label(to) ?? to.title,
        tone: state.sending || (heard && !listening) ? "agent" : "human",
      };
  return {
    shown,
    text,
    target,
    /** How far the voice the text names is prepared, in percent. */
    preparing,
    /** The text is what went wrong. */
    failed: !!error && !reading && !state.sending,
    count: queue.waiting.length + (queue.current ? 1 : 0),
  };
}

/** An item of the queue: who, in which session, what about, and what kind of thing. */
function QueueRow({
  line,
  item,
  now,
}: {
  line: VoiceLine;
  item: VoiceQueueItem;
  now?: boolean;
}) {
  return (
    <li
      data-kind={item.kind}
      data-now={now || undefined}
      className="flex items-center gap-2 rounded-md px-2 py-1 text-[13px] data-now:bg-accent"
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          item.kind === "request"
            ? "bg-human"
            : item.kind === "error"
              ? "bg-destructive"
              : "bg-agent",
        )}
      />
      <QueueWho line={line} item={item} />
      <span
        data-about
        className="min-w-0 flex-1 truncate text-muted-foreground"
      >
        {item.about}
      </span>
      <span className="shrink-0 text-[11px] text-faint">
        {voiceQueueKindLabels[item.kind]}
      </span>
    </li>
  );
}

/**
 * Words said to no session: a tap puts them in the box of the session on the screen, if
 * there is one.
 */
function KeptRow({
  line,
  kept,
}: {
  line: VoiceLine;
  kept: NonNullable<VoiceLineState["kept"]>;
}) {
  return (
    <div
      data-kept
      className="flex items-center gap-1 border-t pt-2 text-[13px] first:border-t-0 first:pt-0"
    >
      <button
        type="button"
        data-place
        disabled={!kept.to}
        onClick={line.placeKept}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left enabled:hover:bg-accent"
      >
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-human" />
        <span className="min-w-0 flex-1 truncate">{kept.text}</span>
        {kept.to && <Target label={kept.to.label} tone="human" />}
        <span className="shrink-0 text-[11px] text-faint">Kept</span>
      </button>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => void navigator.clipboard.writeText(kept.text)}
      >
        Copy
      </Button>
      <Button variant="ghost" size="xs" onClick={line.discardKept}>
        Discard
      </Button>
    </div>
  );
}

/** The line as the desktop's pill shows it over the other apps. */
function pillView(
  line: VoiceLine,
  state: VoiceLineState,
  keys: string,
): PillView {
  const { shown, text, target, failed, count } = lineRow(line, state);
  const { queue, reading, request } = state;
  return {
    label: shown.label,
    tone: shown.tone,
    live: shown.live,
    text:
      reading?.preparing && !state.sending
        ? preparingText(reading.preparing)
        : text,
    failed,
    target,
    count,
    keys: holdLabel(keys),
    quiet: state.quiet,
    handsFree: state.handsFree,
    canSkip: !!(queue.current || request),
    canQuiet: !!(reading || queue.current),
  };
}

/**
 * The voice line in the app's bar while it is on; in a narrow window, on a line of its own
 * under the bar (`slot`), always as tall whatever it says. Its key turns it on from anywhere,
 * held to talk or tapped twice for hands-free, and its own row turns it off: off, the bar
 * shows nothing of it. What waits in its queue opens from the number in the row, and by
 * itself when the line reads a request, over the work.
 */
export function VoiceControls({
  chat,
  actors,
  busy,
  perform,
  slot,
}: {
  chat: Chat;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
  /** Where the line goes under the bar in a narrow window. */
  slot?: HTMLElement | null;
}) {
  const line = useLine();
  useVoiceKeys(line);
  const state = useLineState((state) => state);
  const keys = holdKeys.use();
  const on = !!state?.on;
  useDesktopVoice(
    line,
    keys,
    line && state && on ? pillView(line, state, keys) : undefined,
  );
  const wide = useMedia(LG);
  const rowRef = useRef<HTMLDivElement>(null);
  // The queue: closed but on request; open by itself while the request just read waits.
  const [open, setOpen] = useState(false);
  const opened = useRef<string>(undefined);
  const requestId = state?.request?.id;
  useEffect(() => {
    if (requestId && opened.current !== requestId) {
      opened.current = requestId;
      setOpen(true);
    } else if (!requestId && opened.current) {
      opened.current = undefined;
      setOpen(false);
    }
  }, [requestId]);
  useEffect(() => {
    if (!on) setOpen(false);
  }, [on]);
  if (!line || !state) return null;
  const { queue, reading, request, error, kept } = state;
  const { shown, text, target, preparing, failed, count } = lineRow(
    line,
    state,
  );
  // What waits for the person: the queue, and words said to no session.
  const waiting = count + (kept ? 1 : 0);
  const row = (
    <div
      ref={rowRef}
      role="status"
      aria-label="Voice line"
      data-voice-row
      className="flex h-9 min-w-0 items-center gap-2 rounded-full border border-human/40 bg-card px-3 max-lg:w-full lg:max-w-[40rem] lg:flex-1"
    >
      <span
        data-state={shown.label}
        className="flex shrink-0 items-center gap-1.5 text-xs font-semibold"
      >
        <span
          aria-hidden
          className={cn(
            "size-2 rounded-full",
            lights[shown.tone],
            shown.live && "animate-pulse motion-reduce:animate-none",
          )}
        />
        {shown.label}
      </span>
      {shown.live && <Level />}
      <span
        data-text
        className={cn(
          "min-w-0 flex-1 truncate text-[13px]",
          failed && "text-destructive",
          preparing !== undefined && "text-muted-foreground",
        )}
      >
        {text}
      </span>
      {preparing !== undefined && (
        <span
          data-preparing={preparing}
          className="shrink-0 text-[13px] text-muted-foreground tabular-nums"
        >
          {preparing}%
        </span>
      )}
      {target && <Target {...target} />}
      {state.sending ? (
        <button
          type="button"
          data-keep
          title={
            state.sending.answer
              ? "Do not send it"
              : "Keep it in the session's box"
          }
          onClick={() => line.silence()}
          className="shrink-0 rounded-sm border border-input px-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
        >
          Esc
          <span className="sr-only">
            {state.sending.answer
              ? " — Don’t send"
              : " — Keep in the session draft"}
          </span>
        </button>
      ) : (
        <kbd
          title="Hold to talk, tap twice for hands-free"
          className="shrink-0 rounded-sm border border-input px-1 font-mono text-[11px] text-muted-foreground max-xl:hidden"
        >
          {holdLabel(keys)}
        </kbd>
      )}
      {waiting > 0 && (
        <PopoverTrigger
          render={
            <button
              type="button"
              data-queue-count
              aria-label={`Queue, ${waiting}`}
              title="Queue"
              className="h-6 shrink-0 rounded-full border border-human/40 px-2 font-mono text-[11px] text-human-foreground tabular-nums hover:underline"
            />
          }
        >
          {waiting}
        </PopoverTrigger>
      )}
      <span className="-mr-1.5 flex shrink-0 items-center">
        {(queue.current || request) && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Skip"
            title="Skip"
            onClick={line.skip}
          >
            <SkipForwardIcon />
          </Button>
        )}
        {state.quiet ? (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Resume"
            title="Resume"
            onClick={line.resume}
          >
            <PlayIcon />
          </Button>
        ) : (
          (reading || queue.current) && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Quiet"
              title="Quiet (Esc)"
              onClick={() => line.silence()}
            >
              <PauseIcon />
            </Button>
          )
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Hands-free"
          title="Hands-free"
          aria-pressed={state.handsFree}
          onClick={() => line.setHandsFree(!state.handsFree)}
          className="text-muted-foreground aria-pressed:bg-human/15 aria-pressed:text-human-foreground"
        >
          <HeadsetIcon />
        </Button>
        {error && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Dismiss"
            title="Dismiss"
            onClick={line.dismiss}
          >
            <XIcon />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Voice off"
          title="Voice off"
          data-voice-off
          onClick={() => line.setOn(false)}
        >
          <PowerIcon />
        </Button>
      </span>
    </div>
  );
  return (
    <Popover
      open={open && waiting + (request ? 1 : 0) > 0}
      onOpenChange={setOpen}
    >
      {on && wide && row}
      {on &&
        !wide &&
        slot &&
        createPortal(
          <div
            data-voice-strip
            className="flex h-12 items-center border-b px-3"
          >
            {row}
          </div>,
          slot,
        )}
      <PopoverContent
        anchor={rowRef}
        align="end"
        sideOffset={6}
        initialFocus={false}
        finalFocus={false}
        aria-label="Queue"
        data-voice-queue
        className="max-h-[min(70vh,32rem)] w-[min(34rem,calc(100vw-1rem))] overflow-y-auto"
      >
        {count > 0 && (
          <ol className="flex flex-col gap-0.5">
            {queue.current && <QueueRow line={line} item={queue.current} now />}
            {queue.waiting.map((item) => (
              <QueueRow
                key={`${item.session}:${item.key}`}
                line={line}
                item={item}
              />
            ))}
          </ol>
        )}
        {kept && <KeptRow line={line} kept={kept} />}
        {request && (
          <div
            data-request
            className="flex flex-col gap-1.5 border-t pt-2 first:border-t-0 first:pt-0"
          >
            {state.requestOnScreen && (
              <p className="text-xs text-muted-foreground">Answer on screen.</p>
            )}
            <ApprovalCard
              approval={request}
              chat={chat}
              actors={actors}
              busy={busy}
              perform={perform}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
