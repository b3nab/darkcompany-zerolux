import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AudioLinesIcon,
  PauseIcon,
  PlayIcon,
  PowerIcon,
  SkipForwardIcon,
} from "lucide-react";
import { cn } from "cn";
import { voiceLineStatus, voiceQueueKindLabels } from "@zerolux/chat";
import type { Chat, Perform, VoiceLine, VoiceQueueItem } from "@zerolux/chat";
import type { Actor } from "./api";
import { ApprovalCard } from "./Approvals";
import { holdKeys, holdLabel, holds, letGo } from "./voice-keys";
import { useLine, useLineLevel, useLineState } from "./voice-line";
import { Button } from "@/components/ui/button";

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
      className="inline-flex max-w-56 shrink-0 items-center gap-1.5 truncate rounded-full bg-accent px-2 py-0.5 text-xs"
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

/**
 * Where the pill hangs: under the Voice button, its right edge on the button's, measured again
 * as the window or the bar changes.
 */
function useUnderVoice(on: boolean) {
  const strip = useRef<HTMLDivElement>(null);
  const [inset, setInset] = useState<number>();
  useLayoutEffect(() => {
    if (!on) return;
    const place = () => {
      const button = document.querySelector("[data-voice-button]");
      if (!strip.current || !button) return;
      setInset(
        Math.max(
          0,
          strip.current.getBoundingClientRect().right -
            button.getBoundingClientRect().right,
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
  return { strip, inset };
}

/** Voice, in the app's bar: the line on or off, for every session. */
export function VoiceButton() {
  const line = useLine();
  const on = useLineState((state) => state.on);
  const waiting = useLineState((state) => state.queue.waiting.length) ?? 0;
  if (!line) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={!!on}
      data-voice-button
      title={`Voice, hold ${holdLabel(holdKeys.current())} to talk`}
      onClick={line.toggle}
      className="relative gap-1.5 rounded-full border px-2.5 text-muted-foreground aria-pressed:border-human aria-pressed:text-human-foreground"
    >
      <AudioLinesIcon />
      <span className="max-md:sr-only">Voice</span>
      {on && waiting > 0 && (
        <span className="font-mono text-[11px] tabular-nums">{waiting}</span>
      )}
    </Button>
  );
}

/**
 * The voice line while it is on, hanging from Voice above the work and pushing it down, so it
 * covers no session's name or signals: what it does, where words go or who speaks,
 * what waits in its queue, and the request it just read, to answer by voice or here.
 */
export function VoicePill({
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
  const { strip, inset } = useUnderVoice(!!state?.on);
  if (!line || !state?.on) return null;
  const shown = voiceLineStatus(state);
  const { queue, reading, request, heard, error } = state;
  const speaker = reading && line.label(reading.session);
  const listening = shown.live;
  return (
    <div
      ref={strip}
      data-voice-strip
      className="flex shrink-0 justify-end px-3"
      style={inset === undefined ? undefined : { paddingRight: inset }}
    >
      <div
        role="status"
        aria-label="Voice line"
        className="flex w-[min(36rem,100%)] flex-col gap-2 rounded-b-xl border border-t-0 border-human/40 bg-popover p-2.5 text-popover-foreground shadow-md"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            data-state={shown.label}
            className="flex min-w-24 shrink-0 items-center gap-1.5 text-xs font-semibold"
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
          <span className="min-w-0 flex-1 truncate text-[13px]">
            {state.sending
              ? state.sending.text
              : reading
                ? queue.current?.key === reading.key
                  ? queue.current.about
                  : reading.text
                : heard && !listening
                  ? heard.text
                  : undefined}
          </span>
          {state.sending ? (
            state.sending.to && (
              <Target
                label={line.label(state.sending.to) ?? state.sending.to.title}
                tone="agent"
              />
            )
          ) : reading && speaker ? (
            <Target label={speaker} tone="agent" />
          ) : listening || !heard ? (
            state.target && (
              <Target
                label={line.label(state.target) ?? state.target.title}
                tone="human"
              />
            )
          ) : (
            heard.to && (
              <Target
                label={line.label(heard.to) ?? heard.to.title}
                tone="agent"
              />
            )
          )}
          {(queue.current || queue.waiting.length > 0) && (
            <span
              title="Waiting"
              className="rounded-full bg-accent px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums"
            >
              {queue.waiting.length}
            </span>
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
              className="shrink-0 rounded-sm border border-input px-1 font-mono text-[11px] text-muted-foreground max-sm:hidden"
            >
              {holdLabel(keys)}
            </kbd>
          )}
          <span className="flex shrink-0 items-center">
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
              size="xs"
              aria-pressed={state.handsFree}
              onClick={() => line.setHandsFree(!state.handsFree)}
              className="text-muted-foreground aria-pressed:text-human-foreground"
            >
              Hands-free
            </Button>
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
        {(queue.current || queue.waiting.length > 0) && (
          <ol
            aria-label="Queue"
            className="flex flex-col gap-0.5 border-t pt-1.5"
          >
            {[...(queue.current ? [queue.current] : []), ...queue.waiting]
              .slice(0, 4)
              .map((item) => (
                <li
                  key={`${item.session}:${item.key}`}
                  data-kind={item.kind}
                  data-now={item === queue.current || undefined}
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
              ))}
          </ol>
        )}
        {request && (
          <div data-request className="flex flex-col gap-1.5 border-t pt-2">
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
        {error && (
          <p
            role="alert"
            className="flex items-center gap-2 text-xs text-destructive"
          >
            <span className="min-w-0 flex-1">{error.message}</span>
            <Button variant="ghost" size="xs" onClick={line.dismiss}>
              Dismiss
            </Button>
          </p>
        )}
      </div>
    </div>
  );
}
