import { useEffect, useRef, useState } from "react";
import {
  HeadsetIcon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  PowerIcon,
  SkipForwardIcon,
} from "lucide-react";
import { cn } from "cn";
import { audioLevel } from "@zerolux/chat";
import { answerMicrophone, toLine } from "./desktop-voice";
import type { PillAction, PillView, ToPill } from "./desktop-voice";
import { useRecorder } from "./recorder";
import { Level, lights, Target } from "./voice-pill";
import { Button } from "@/components/ui/button";

/** The desktop's voice pill, over the other apps: a page of its own. */
declare global {
  interface Window {
    zeroluxPill?: Readonly<{ platform: "macos" | "windows" | "linux" }>;
  }
}

/** Whether this page is the desktop's voice pill. */
export const voicePill = () =>
  typeof window !== "undefined" ? window.zeroluxPill : undefined;

/**
 * The voice line over the other apps, while no ZeroLux window is in front: what it does, its
 * words, who speaks or where words go, and its controls; held, Talk speaks to it. The line
 * itself stays in its window: this shows it and records for it.
 */
export function VoicePill() {
  const [view, setView] = useState<PillView>();
  const recorder = useRecorder();
  const mic = useRef(recorder);
  mic.current = recorder;
  const [answer] = useState(() =>
    answerMicrophone(
      {
        start: () => mic.current.start(),
        stop: () => mic.current.stop(),
        cancel: () => mic.current.cancel(),
        level: () => mic.current.level(),
      },
      toLine,
    ),
  );
  const [level] = useState(() => () => audioLevel(mic.current.level()));
  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    void import("@tauri-apps/api/webviewWindow").then(
      async ({ getCurrentWebviewWindow }) => {
        const unlisten = await getCurrentWebviewWindow().listen<ToPill>(
          "zerolux-voice-pill",
          ({ payload }) => {
            if (payload.kind === "state") setView(payload.state);
            else void answer(payload);
          },
        );
        if (live) stop = unlisten;
        else unlisten();
      },
    );
    return () => {
      live = false;
      stop?.();
    };
  }, [answer]);
  if (!view) return null;
  const act = (action: PillAction) =>
    void toLine({ kind: "act", action }).catch(() => {});
  return (
    <div className="flex h-screen items-center p-1">
      <div
        role="status"
        aria-label="Voice line"
        data-voice-pill
        className="flex h-10 w-full min-w-0 items-center gap-2 rounded-full border border-human/40 bg-card px-3 text-card-foreground"
      >
        <span
          data-state={view.label}
          className="flex shrink-0 items-center gap-1.5 text-xs font-semibold"
        >
          <span
            aria-hidden
            className={cn(
              "size-2 rounded-full",
              lights[view.tone],
              view.live && "animate-pulse motion-reduce:animate-none",
            )}
          />
          {view.label}
        </span>
        {recorder.recording && <Level level={level} />}
        <span
          data-text
          className={cn(
            "min-w-0 flex-1 truncate text-[13px]",
            view.failed && "text-destructive",
          )}
        >
          {view.text}
        </span>
        {view.target && <Target {...view.target} />}
        {view.count > 0 && (
          <span
            data-queue-count
            className="shrink-0 font-mono text-[11px] text-human-foreground tabular-nums"
          >
            {view.count}
          </span>
        )}
        <span className="-mr-1.5 flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Talk"
            title={`Hold to talk (${view.keys})`}
            onPointerDown={() => act("press")}
            onPointerUp={() => act("release")}
            onPointerCancel={() => act("release")}
          >
            <MicIcon />
          </Button>
          {view.canSkip && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Skip"
              title="Skip"
              onClick={() => act("skip")}
            >
              <SkipForwardIcon />
            </Button>
          )}
          {view.quiet ? (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Resume"
              title="Resume"
              onClick={() => act("resume")}
            >
              <PlayIcon />
            </Button>
          ) : (
            view.canQuiet && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Quiet"
                title="Quiet"
                onClick={() => act("silence")}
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
            aria-pressed={view.handsFree}
            onClick={() => act("handsFree")}
            className="text-muted-foreground aria-pressed:bg-human/15 aria-pressed:text-human-foreground"
          >
            <HeadsetIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Voice off"
            title="Voice off"
            onClick={() => act("off")}
          >
            <PowerIcon />
          </Button>
        </span>
      </div>
    </div>
  );
}
