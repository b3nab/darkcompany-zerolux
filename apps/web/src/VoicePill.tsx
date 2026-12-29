import { useEffect, useRef, useState } from "react";
import { audioLevel } from "@zerolux/chat";
import { answerMicrophone, toLine } from "./desktop-voice";
import type { PillAction, PillView, ToPill } from "./desktop-voice";
import { useRecorder } from "./recorder";
import { TalkSign, VoiceActs, Who, Words } from "./voice-bar";
import { Level } from "./voice-pill";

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
 * The voice line over the other apps, while no ZeroLux window is in front: who speaks or whom
 * one speaks to, the words, and its controls; its sign, held, talks to it. The line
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
        className="flex h-full w-full min-w-0 items-center gap-2.5 rounded-[14px] border bg-popover pr-1.5 pl-2 text-popover-foreground"
      >
        <TalkSign
          view={view}
          level={<Level level={level} />}
          press={() => act("press")}
          release={() => act("release")}
          className="size-8 rounded-[9px]"
        />
        <span className="flex min-w-0 flex-1 flex-col text-[13px] leading-[18px]">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <Who view={view} />
            {view.count > 0 && !view.quiet && (
              <span
                data-queue-count
                className="ml-auto shrink-0 pl-2 text-[12px] text-faint tabular-nums"
              >
                {view.count} waiting
              </span>
            )}
          </span>
          <span className="flex min-w-0">
            <Words view={view} />
          </span>
        </span>
        <VoiceActs view={view} act={act} />
      </div>
    </div>
  );
}
