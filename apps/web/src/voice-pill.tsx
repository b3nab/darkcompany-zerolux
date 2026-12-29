import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "lucide-react";
import { cn } from "cn";
import {
  prepared,
  preparingText,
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
import { useReducedMotion } from "./motion";
import { TalkSign, VoiceActs, Who, Words } from "./voice-bar";
import { useLine, useLineLevel, useLineState } from "./voice-line";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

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
 * What the line shows now, the same in its window and over the other apps: what it does, its
 * words or how far the voice it waits for is prepared, and where they go or who speaks.
 */
function lineView(
  line: VoiceLine,
  state: VoiceLineState,
  keys: string,
): PillView {
  const { queue, reading, heard, error, request } = state;
  const shown = voiceLineStatus(state);
  const listening = !!shown.live;
  const failed = !!error && !reading && !state.sending;
  const text = state.sending
    ? state.sending.text
    : reading
      ? reading.preparing
        ? preparingText(reading.preparing)
        : queue.current?.key === reading.key
          ? queue.current.about
          : reading.text
      : error
        ? error.message
        : heard && !listening && !state.quiet
          ? heard.text
          : undefined;
  const to = state.sending
    ? state.sending.to
    : reading
      ? reading.session
      : listening || !heard
        ? state.target
        : heard.to;
  const session = to ? line.session(to) : undefined;
  return {
    sign: listening
      ? "hears"
      : state.sending ||
          reading?.preparing ||
          ["transcribing", "sending"].includes(state.phase)
        ? "works"
        : reading
          ? "speaks"
          : failed
            ? "failed"
            : state.quiet
              ? "quiet"
              : heard && heard.outcome !== "missed"
                ? "done"
                : "ready",
    who:
      to && !failed
        ? {
            agent: session?.agent,
            harness: session?.harness,
            title:
              session?.title ||
              (typeof to === "string" ? undefined : to.title) ||
              "Untitled session",
          }
        : undefined,
    label: shown.label,
    live: listening,
    text,
    failed,
    preparing:
      reading?.preparing && !state.sending
        ? prepared(reading.preparing)
        : undefined,
    // What is read now does not wait.
    count: queue.waiting.length + (queue.current && !reading ? 1 : 0),
    keys: holdLabel(keys),
    quiet: state.quiet,
    handsFree: state.handsFree,
    canSkip: !!(queue.current || request),
    canQuiet: !!(reading || queue.current),
  };
}

/** An item of the queue: who, in which session, and what about, as a row of the home. */
function QueueRow({
  line,
  item,
  now,
}: {
  line: VoiceLine;
  item: VoiceQueueItem;
  now?: boolean;
}) {
  const session = line.session(item.record);
  return (
    <li
      data-kind={item.kind}
      data-now={now || undefined}
      className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] data-now:bg-accent"
    >
      {session?.agent || !session?.harness ? (
        <ActorMark
          kind="agent"
          name={session?.agent ?? "?"}
          className="size-7 text-[12px]"
        />
      ) : (
        <HarnessMark
          harness={session.harness}
          className="size-7 rounded-lg bg-foreground/6"
        />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-1.5">
          {session?.agent && (
            <span data-who className="max-w-28 shrink-0 truncate font-medium">
              {session.agent}
            </span>
          )}
          <span
            data-title
            className={cn(
              "min-w-0 truncate",
              session?.agent ? "text-faint" : "font-medium",
            )}
          >
            {session?.title || "Untitled session"}
          </span>
          <span className="ml-auto shrink-0 pl-2 text-[12px] text-faint">
            {now ? "Now" : voiceQueueKindLabels[item.kind]}
          </span>
        </span>
        <span
          data-about
          className={cn(
            "truncate text-muted-foreground",
            item.kind === "request" && "text-attention",
            item.kind === "error" && "text-destructive",
          )}
        >
          {item.about}
        </span>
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
        <span className="min-w-0 flex-1 truncate">{kept.text}</span>
        {kept.to && (
          <span
            data-target
            className="max-w-48 truncate text-[12.5px] text-faint"
          >
            {kept.to.label}
          </span>
        )}
        <span className="shrink-0 text-[12px] text-faint">Kept</span>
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

/**
 * The voice line while it is on, on a line of its own (`slot`), always as tall whatever it
 * says. Its key turns it on from anywhere, held to talk or tapped twice for hands-free, and
 * its own row turns it off: off, nothing of it shows. What waits in its queue opens from the number in the row, and by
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
  /** Where the line goes. */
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
    line && state && on ? lineView(line, state, keys) : undefined,
  );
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
  const view = lineView(line, state, keys);
  // What waits for the person: the queue, and words said to no session.
  const waiting = view.count + (kept ? 1 : 0);
  const row = (
    <div
      ref={rowRef}
      role="status"
      aria-label="Voice line"
      data-voice-row
      className="flex h-full min-w-0 flex-1 items-center gap-2.5"
    >
      <TalkSign
        view={view}
        level={<Level />}
        press={line.press}
        release={line.release}
        className="size-7 rounded-lg"
      />
      <span
        data-target={view.who ? "" : undefined}
        className="flex max-w-[45%] min-w-0 shrink-0 items-baseline gap-1.5 text-[13.5px]"
      >
        <Who view={view} />
      </span>
      <span className="flex min-w-0 flex-1 text-[13.5px]">
        <Words view={view} />
      </span>
      {state.sending && (
        <Button
          variant="ghost"
          size="sm"
          data-keep
          title={
            state.sending.answer
              ? "Do not send it"
              : "Keep it in the session's box"
          }
          onClick={() => line.silence()}
        >
          {state.sending.answer ? "Don't send" : "Keep"}
          <Kbd>Esc</Kbd>
        </Button>
      )}
      {waiting > 0 && (
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              data-queue-count
              aria-label={`Queue, ${waiting}`}
              title="Queue"
              className="text-muted-foreground tabular-nums aria-expanded:bg-accent"
            />
          }
        >
          {waiting} waiting
        </PopoverTrigger>
      )}
      {error && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Dismiss"
          title="Dismiss"
          onClick={line.dismiss}
        >
          <XIcon />
        </Button>
      )}
      <VoiceActs
        view={view}
        act={(what) =>
          ({
            skip: line.skip,
            silence: () => line.silence(),
            resume: line.resume,
            handsFree: () => line.setHandsFree(!state.handsFree),
            off: () => line.setOn(false),
          })[what]()
        }
      />
    </div>
  );
  return (
    <Popover
      open={open && waiting + (request ? 1 : 0) > 0}
      onOpenChange={setOpen}
    >
      {on &&
        slot &&
        createPortal(
          <div data-voice-strip className="flex h-10 items-center pr-1.5 pl-3">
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
        {(view.count > 0 || queue.current) && (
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
