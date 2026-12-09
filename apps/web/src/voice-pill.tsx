import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AudioLinesIcon,
  HeadsetIcon,
  PauseIcon,
  PlayIcon,
  PowerIcon,
  SkipForwardIcon,
  XIcon,
} from "lucide-react";
import { cn } from "cn";
import { voiceLineStatus, voiceQueueKindLabels } from "@zerolux/chat";
import type { Chat, Perform, VoiceLine, VoiceQueueItem } from "@zerolux/chat";
import type { Actor } from "./api";
import { ApprovalCard } from "./Approvals";
import { holdKeys, holdLabel, holds, letGo } from "./voice-keys";
import { useLine, useLineLevel, useLineState } from "./voice-line";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

const lights = {
  human: "bg-human",
  agent: "bg-agent",
  destructive: "bg-destructive",
  faint: "bg-faint",
};

/** How loud the microphone hears, while it listens. */
function Level() {
  const level = useLineLevel();
  const bars = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = requestAnimationFrame(function draw() {
      const at = level();
      bars.current?.childNodes.forEach((bar, i) => {
        (bar as HTMLElement).style.height =
          `${Math.max(3, at * 16 * (1 - Math.abs(i - 2) * 0.2))}px`;
      });
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [level]);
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
function Target({ label, tone }: { label: string; tone: "agent" | "human" }) {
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
  useEffect(() => {
    if (!line) return;
    let holding = false;
    const down = (event: KeyboardEvent) => {
      if (holds(keys, event)) {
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
  }, [line, keys]);
}

// The widest the line's row is over the work, in pixels (34rem).
const ROW = 544;

/**
 * Where Voice's right edge is from the window's, for the line laid over the work under it when
 * the bar has no room for it: measured again as the window or the bar changes.
 */
function useVoiceRight(on: boolean) {
  const [right, setRight] = useState(12);
  useLayoutEffect(() => {
    if (!on) return;
    const place = () => {
      const button = document.querySelector("[data-voice-button]");
      if (!button) return;
      // Under Voice, but never past the window's left edge.
      const window = document.documentElement.clientWidth;
      const width = Math.min(ROW, window - 16);
      setRight(
        Math.max(
          8,
          Math.min(
            window - button.getBoundingClientRect().right,
            window - width - 8,
          ),
        ),
      );
    };
    place();
    addEventListener("resize", place);
    const bar = document.querySelector("[data-voice-button]")?.parentElement;
    const resized =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(place);
    if (bar) resized?.observe(bar);
    return () => {
      removeEventListener("resize", place);
      resized?.disconnect();
    };
  }, [on]);
  return right;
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
 * Voice in the app's bar, and the voice line beside it while it is on, in the bar itself; in
 * a narrow window, over the work under the bar. What waits in its queue opens from the number
 * on Voice, and by itself when the line reads a request, over the work: nothing of the line
 * moves or covers the work unasked.
 */
export function VoiceControls({
  chat,
  actors,
  busy,
  perform,
}: {
  chat: Chat;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
}) {
  const line = useLine();
  useVoiceKeys(line);
  const state = useLineState((state) => state);
  const keys = holdKeys.use();
  const on = !!state?.on;
  const right = useVoiceRight(on);
  const row = useRef<HTMLDivElement>(null);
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
  const { queue, reading, request, heard, error } = state;
  const count = queue.waiting.length + (queue.current ? 1 : 0);
  const voice = (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={on}
      data-voice-button
      title={`Voice, hold ${holdLabel(keys)} to talk`}
      onClick={line.toggle}
      className="gap-1.5 rounded-full px-2.5 text-muted-foreground aria-pressed:text-human-foreground"
    >
      <AudioLinesIcon />
      <span className="max-md:sr-only">Voice</span>
    </Button>
  );
  const shown = voiceLineStatus(state);
  const speaker = reading && line.label(reading.session);
  const listening = shown.live;
  const text = state.sending
    ? state.sending.text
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
  return (
    <Popover
      open={open && count + (request ? 1 : 0) > 0}
      onOpenChange={setOpen}
    >
      {on && (
        <div
          ref={row}
          role="status"
          aria-label="Voice line"
          data-voice-row
          style={{ "--voice-right": `${right}px` } as React.CSSProperties}
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border border-human/40 bg-card px-3 lg:max-w-[40rem] max-lg:fixed max-lg:top-13 max-lg:right-(--voice-right) max-lg:z-40 max-lg:w-[min(34rem,calc(100vw-1rem))] max-lg:shadow-lg"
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
          {listening && <Level />}
          <span
            data-text
            className={cn(
              "min-w-0 flex-1 truncate text-[13px]",
              error && !reading && !state.sending && "text-destructive",
            )}
          >
            {text}
          </span>
          {reading && speaker ? (
            <Target label={speaker} tone="agent" />
          ) : (
            to && (
              <Target
                label={line.label(to) ?? to.title}
                tone={
                  state.sending || (heard && !listening) ? "agent" : "human"
                }
              />
            )
          )}
          {state.sending ? (
            <button
              type="button"
              data-keep
              title="Keep it in the session's box"
              onClick={() => line.silence()}
              className="shrink-0 rounded-sm border border-input px-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
            >
              Esc
            </button>
          ) : (
            <kbd
              title="Hold to talk, tap twice for hands-free"
              className="shrink-0 rounded-sm border border-input px-1 font-mono text-[11px] text-muted-foreground max-xl:hidden"
            >
              {holdLabel(keys)}
            </kbd>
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
              onClick={() => line.setOn(false)}
            >
              <PowerIcon />
            </Button>
          </span>
        </div>
      )}
      <span
        className={cn(
          "flex shrink-0 items-center rounded-full border",
          on && "border-human",
        )}
      >
        {voice}
        {on && count > 0 && (
          <PopoverTrigger
            render={
              <button
                type="button"
                data-queue-count
                aria-label={`Queue, ${count}`}
                title="Queue"
                className="-ml-1 h-7 rounded-full pr-2.5 pl-1 font-mono text-[11px] text-human-foreground tabular-nums hover:underline"
              />
            }
          >
            {count}
          </PopoverTrigger>
        )}
      </span>
      <PopoverContent
        anchor={row}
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
