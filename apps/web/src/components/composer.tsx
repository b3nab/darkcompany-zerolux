import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ComponentProps, ReactNode, RefObject } from "react";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronLeftIcon,
  LoaderCircleIcon,
  MicIcon,
  PlusIcon,
  SquareIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  audioLevel,
  composerAction,
  dictated,
  HOLD_MS,
  useVoiceInput,
} from "@zerolux/chat";
import type { VoiceIssue, VoiceTargets } from "@zerolux/chat";
import { desktopConnection, openMicrophoneSettings } from "../desktop";
import { cn } from "cn";
import { useRecorder } from "../recorder";
import { useNavigationGuard } from "../navigation-guard";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function VoiceNotice({
  issue,
  canRetry,
  platform,
  openSettings,
  onDismiss,
}: {
  issue: VoiceIssue;
  canRetry: boolean;
  platform?: "macos" | "windows" | "linux";
  openSettings: () => Promise<void>;
  onDismiss: () => void;
}) {
  const [settingsFailed, setSettingsFailed] = useState(false);
  const pane = platform === "macos" || platform === "windows";
  const hint = !issue.microphoneBlocked
    ? undefined
    : !platform
      ? "Check this site's microphone permission in your browser."
      : !pane || settingsFailed
        ? "Check microphone access in system settings."
        : undefined;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-card py-1 pl-3 pr-1">
      <p role="alert" className="min-w-0 flex-1 text-sm">
        {issue.message}
        {hint && <> {hint}</>}
      </p>
      {issue.microphoneBlocked && pane && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            void openSettings().catch(() => setSettingsFailed(true))
          }
        >
          Microphone settings
        </Button>
      )}
      {issue.retry && canRetry && (
        <Button type="button" size="sm" variant="ghost" onClick={issue.retry}>
          Try again
        </Button>
      )}
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Dismiss voice error"
        onClick={() => {
          issue.dismiss();
          onDismiss();
        }}
      >
        <XIcon />
      </Button>
    </div>
  );
}

/** What "+" adds to what goes: files, images. */
interface ComposerAdd {
  label: string;
  /** What one writes for the same. */
  keys?: string;
  icon: ReactNode;
  take: () => void;
}

/** Holding the primary button long enough opens its other ways to send. */
const HOLD = 450;
/** How far left a held Dictate is slid to drop its recording, in pixels. */
const CANCEL = 110;

/**
 * Where you write, to a chat or a session: one card holding what goes with the text, the
 * text, and one row of controls ending in the primary button, the only filled one. It sends
 * the text and interrupts a working agent; dictation takes the text's place, then its words
 * come.
 */
export function Composer({
  label,
  placeholder,
  hint,
  takeHint,
  mono,
  text,
  setText,
  extra = false,
  extraKept = false,
  open,
  busy,
  working = false,
  blocked = false,
  box,
  textarea,
  above,
  chips,
  add,
  settings,
  meter,
  error,
  send,
  later,
  interrupt,
  voice,
  talk,
}: {
  /** Names the box for screen readers. */
  label: string;
  placeholder: string;
  /** The key that takes what the placeholder offers. */
  hint?: string;
  takeHint?: () => void;
  /** What is written is a command. */
  mono?: boolean;
  text: string;
  setText: (text: string) => void;
  /** Something goes besides the text, as images: Send stands even with no words. */
  extra?: boolean;
  /** It is kept with the draft, as the text is: leaving the view loses none of it. */
  extraKept?: boolean;
  /** It can be written to. */
  open: boolean;
  busy: boolean;
  /** The agent works: with the box empty the primary button interrupts it. */
  working?: boolean;
  /** What is picked cannot go, as a file that is no image: Send waits. */
  blocked?: boolean;
  box?: RefObject<HTMLTextAreaElement | null>;
  /** The text's own keys, pasting and selection, as each composer reads them. */
  textarea?: Pick<
    ComponentProps<"textarea">,
    "onKeyDown" | "onPaste" | "onSelect"
  >;
  /** Above the card: the queue, the plan, suggestions. */
  above?: ReactNode;
  /** In the card, above the text: what goes with it. */
  chips?: ReactNode;
  add?: ComposerAdd[];
  /** In the row, after "+": the session's settings. */
  settings?: ReactNode;
  /** In the row, before the microphone: how full the context is. */
  meter?: ReactNode;
  error?: string;
  send: () => void;
  /** Other ways to send while the agent works, on holding the primary button: into the turn in
   * progress, or in place of it. */
  later?: { steer: () => void; stop: () => void };
  interrupt?: () => void;
  /** Whether dictation is in words here, and where its recordings wait. */
  voice: Omit<VoiceTargets, "write">;
  /** Talking with its session: how it starts, and its row while it goes on, over the text. */
  talk?: { on: boolean; start: ReactNode; row: ReactNode };
}) {
  const recorder = useRecorder();
  const own = useRef<HTMLTextAreaElement>(null);
  const field = box ?? own;
  const speech = useVoiceInput(recorder, {
    ...voice,
    write: (said) => setText(dictated(text, said)),
  });
  useNavigationGuard(() =>
    speech.pending()
      ? "Voice input is still recording or processing."
      : extra && !extraKept
        ? "Send or remove the attached files before leaving this workspace."
        : busy
          ? "Wait for the current action to finish."
          : undefined,
  );
  const [holding, setHolding] = useState(false);
  const menuHold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const opened = useRef(false);
  // The box grows with its text, however it came (typed, dictated, a draft brought back),
  // up to a few lines; then it scrolls. Back from a recording, it is drawn anew.
  const fit = useCallback(() => {
    const at = field.current;
    if (!at) return;
    at.style.height = "auto";
    at.style.height = `${at.scrollHeight}px`;
  }, [field]);
  useLayoutEffect(fit, [fit, text, speech.dictating, speech.transcribing]);
  // Narrower or wider, as when its page moves beside another, its lines wrap anew.
  useEffect(() => {
    const at = field.current;
    if (!at || typeof ResizeObserver === "undefined") return;
    let width = at.clientWidth;
    const watch = new ResizeObserver(() => {
      if (at.clientWidth === width) return;
      width = at.clientWidth;
      fit();
    });
    watch.observe(at);
    return () => watch.disconnect();
  }, [field, fit, speech.dictating, speech.transcribing]);
  const filled = !!text.trim() || extra;
  const canDictate = open && voice.transcription;
  const clock = `${Math.floor(recorder.seconds / 60)}:${String(recorder.seconds % 60).padStart(2, "0")}`;
  const ways = working && filled && !speech.dictating && later;

  const action = composerAction({
    filled,
    interruptible: working && !!interrupt,
    dictating: speech.dictating,
    transcribing: speech.transcribing,
  });
  const primary = {
    write: {
      label: "Write it",
      icon: <CheckIcon />,
      take: () => void speech.finish(),
      disabled: false,
    },
    send: {
      label: "Send",
      icon: <ArrowUpIcon />,
      take: send,
      disabled: busy || !open || !filled || blocked,
    },
    transcribing: {
      label: "Transcribing",
      icon: <LoaderCircleIcon className="animate-spin" />,
      take: () => {},
      disabled: true,
    },
    interrupt: {
      label: "Interrupt",
      icon: <SquareIcon />,
      take: () => interrupt?.(),
      disabled: busy,
    },
  }[action];

  const submits = action === "send";
  // A tap on Dictate records on until the next press; a hold records until it is released,
  // and sliding the held button left drops the recording. The pointer stays with the button,
  // so the release reaches it; a key press is a tap.
  const [held, setHeld] = useState(false);
  const [slide, setSlide] = useState(0);
  const [binned, setBinned] = useState(false);
  const touch = useRef<{
    x: number;
    timer?: ReturnType<typeof setTimeout>;
    dropped: boolean;
  }>(null);
  const letGo = () => {
    clearTimeout(touch.current?.timer);
    touch.current = null;
    setHeld(false);
    setSlide(0);
  };
  const press: ComponentProps<"button"> = {
    onPointerDown: (event) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      // A press that ends a recording is not held.
      const ending = speech.dictating;
      speech.press();
      touch.current = {
        x: event.clientX,
        dropped: false,
        timer: ending ? undefined : setTimeout(() => setHeld(true), HOLD_MS),
      };
    },
    onPointerMove: (event) => {
      const at = touch.current;
      if (!held || !at || at.dropped) return;
      const dx = event.clientX - at.x;
      setSlide(Math.max(-CANCEL, Math.min(0, dx)));
      if (dx > -CANCEL) return;
      at.dropped = true;
      speech.discard();
      letGo();
      setBinned(true);
      navigator.vibrate?.(30);
      setTimeout(() => setBinned(false), 900);
    },
    onPointerUp: () => {
      const dropped = touch.current?.dropped;
      letGo();
      if (!dropped) speech.release();
    },
    onPointerCancel: () => {
      letGo();
      speech.release();
    },
    onClick: (event) => {
      if (event.detail !== 0) return;
      speech.press();
      speech.release();
    },
  };
  // The held button grows and follows the pointer; let go, it springs back.
  const lifted = held
    ? {
        className: "relative z-10 shadow-lg",
        style: {
          transform: `translateX(${slide}px) scale(1.18)`,
          transition: slide ? "none" : undefined,
        },
      }
    : undefined;
  const button = (
    <Button
      type={submits ? "submit" : "button"}
      size="icon-sm"
      aria-label={primary.label}
      aria-keyshortcuts={ways ? "ArrowDown Shift+F10 ContextMenu" : undefined}
      title={primary.label}
      disabled={primary.disabled}
      className="size-8 shrink-0 rounded-full"
      onClick={(event) => {
        // A hold that opened the other ways to send is not a click.
        if (opened.current) {
          event.preventDefault();
          opened.current = false;
        } else if (!submits) primary.take();
      }}
      onKeyDown={(event) => {
        if (!ways) return;
        if (
          event.key === "ArrowDown" ||
          event.key === "ContextMenu" ||
          (event.shiftKey && event.key === "F10")
        ) {
          event.preventDefault();
          setHolding(true);
        }
      }}
      onPointerDown={() => {
        if (!ways) return;
        menuHold.current = setTimeout(() => {
          opened.current = true;
          setHolding(true);
        }, HOLD);
      }}
      onPointerUp={() => clearTimeout(menuHold.current)}
      onPointerLeave={() => clearTimeout(menuHold.current)}
      onContextMenu={(event) => {
        if (!ways) return;
        event.preventDefault();
        setHolding(true);
      }}
    >
      {primary.icon}
    </Button>
  );

  return (
    <form
      className="flex flex-col gap-2 px-3 pt-1 pb-3 group-data-bare/box:p-0 md:px-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (submits && !primary.disabled) send();
      }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
        {above}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {speech.issue && (
          <VoiceNotice
            issue={speech.issue}
            canRetry={open && !busy}
            platform={desktopConnection()?.platform}
            openSettings={openMicrophoneSettings}
            onDismiss={() => field.current?.focus()}
          />
        )}
        <div className="@container/box relative flex flex-col rounded-xl border border-input bg-card shadow-sm transition-[border-color,box-shadow] focus-within:border-faint/70">
          {talk?.on && talk.row}
          {chips && !speech.dictating && !binned && (
            <div className="flex flex-wrap gap-2 px-3 pt-3">{chips}</div>
          )}
          {binned ? (
            <div className="flex min-h-11 items-center px-3.5 pt-2.5">
              <Trash2Icon
                aria-label="Discarded"
                className="composer-bin size-5 text-destructive"
              />
            </div>
          ) : speech.dictating ? (
            <div
              role="status"
              className="flex min-h-11 items-center gap-2.5 px-3.5 pt-2.5 text-sm"
            >
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-full bg-destructive"
              />
              <span className="shrink-0 font-mono">Listening · {clock}</span>
              <Wave level={recorder.level} />
            </div>
          ) : speech.transcribing ? (
            <div
              role="status"
              className="flex min-h-11 items-center gap-2.5 px-3.5 pt-2.5 text-sm text-muted-foreground"
            >
              <LoaderCircleIcon className="size-4 animate-spin" />
              Transcribing…
            </div>
          ) : (
            <textarea
              {...textarea}
              data-composer=""
              ref={field}
              aria-label={label}
              rows={1}
              value={text}
              disabled={!open}
              placeholder={placeholder}
              onChange={(event) => setText(event.target.value)}
              className={cn(
                "max-h-48 min-h-11 resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-sm outline-none placeholder:text-faint disabled:opacity-60",
                mono && "font-mono text-[13px]",
                hint && "pr-16",
              )}
            />
          )}
          {hint && !text && (
            <button
              type="button"
              onClick={takeHint}
              className={cn(
                "absolute right-3 rounded-sm px-1.5 py-0.5 text-[12px] text-faint ring-1 ring-border hover:text-foreground",
                talk?.on ? "top-13.5" : "top-2.5",
              )}
            >
              <span className="pointer-coarse:hidden">{hint}</span>
              <span className="hidden pointer-coarse:inline">Use</span>
            </button>
          )}
          <div className="flex items-center gap-1 px-1.5 pb-1.5">
            {speech.dictating && held ? (
              <span
                className="flex animate-in items-center gap-1 px-1.5 text-sm whitespace-nowrap text-muted-foreground fade-in duration-150"
                style={{
                  opacity: Math.max(0, Math.min(1, 1 + slide / (CANCEL * 0.9))),
                  transform: `translateX(${slide / 2}px)`,
                }}
              >
                <ChevronLeftIcon className="composer-nudge size-4 text-faint" />
                Slide to cancel
              </span>
            ) : speech.dictating || binned ? (
              !binned && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Discard"
                  title="Discard"
                  onClick={speech.discard}
                >
                  <XIcon />
                </Button>
              )
            ) : (
              <>
                {add && add.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      disabled={!open || speech.transcribing}
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Add"
                          title="Add"
                        />
                      }
                    >
                      <PlusIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-60">
                      {add.map((item) => (
                        <DropdownMenuItem key={item.label} onClick={item.take}>
                          {item.icon}
                          {item.label}
                          {item.keys && (
                            <DropdownMenuShortcut>
                              {item.keys}
                            </DropdownMenuShortcut>
                          )}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {settings}
              </>
            )}
            <span className="flex-1" />
            {!speech.dictating && meter}
            {/* One microphone at a time: while one talks here, it is the talk's. */}
            {!speech.dictating && !speech.transcribing && talk?.start}
            {canDictate && !talk?.on && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Dictate"
                title="Dictate"
                aria-pressed={speech.dictating}
                disabled={busy || speech.transcribing}
                {...press}
                style={lifted?.style}
                className={cn(
                  "transition-transform duration-300 ease-[cubic-bezier(0.3,1.45,0.5,1)] aria-pressed:bg-destructive/12 aria-pressed:text-destructive",
                  lifted?.className,
                )}
              >
                <MicIcon />
              </Button>
            )}
            {ways ? (
              <DropdownMenu
                open={holding}
                onOpenChange={(open) => !open && setHolding(false)}
              >
                <DropdownMenuTrigger render={button} />
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={later.steer}>
                    Into this turn
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={later.stop}>
                    Stop and send
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              button
            )}
          </div>
        </div>
      </div>
    </form>
  );
}

/** How many bars the wave holds, and how often a new one comes in on the right. */
const BARS = 34;
const EVERY = 80;

/** What the microphone hears, as bars scrolling left: a new one every 80 ms, flat in silence. */
function Wave({ level }: { level: () => number }) {
  const [bars, setBars] = useState<number[]>(() => Array(BARS).fill(0));
  const read = useRef(level);
  read.current = level;
  useEffect(() => {
    const timer = setInterval(
      () => setBars((all) => [...all.slice(1), audioLevel(read.current())]),
      EVERY,
    );
    return () => clearInterval(timer);
  }, []);
  return (
    <span aria-hidden className="flex h-6 min-w-0 flex-1 items-center gap-0.5">
      {bars.map((bar, i) => (
        <i
          key={i}
          className="max-w-[3px] min-w-0.5 flex-1 rounded-full bg-foreground/70"
          style={{ height: `max(2px, ${bar * 100}%)` }}
        />
      ))}
    </span>
  );
}

/** A picked image or file in the card, with its ✕. */
export function ComposerChip({
  children,
  remove,
  name,
}: {
  children: ReactNode;
  remove: () => void;
  name: string;
}) {
  return (
    <span className="relative">
      {children}
      <button
        type="button"
        aria-label={`Remove ${name}`}
        onClick={remove}
        className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border bg-background text-muted-foreground transition-colors hover:text-foreground"
      >
        <XIcon className="size-3" />
      </button>
    </span>
  );
}
