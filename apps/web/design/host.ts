// The desktop app around a page of the design, where its frame asks for it: the window
// (`:desktop`), the menu bar's panel (`:tray`) and the voice bar over the other apps (`:pill`).
// What the page asks of the app goes to the page around it (`stage.ts`), which has the scene.
const parts = window.name.split(":");
const kind = (["desktop", "tray", "pill"] as const).find((one) =>
  parts.includes(one),
);
type Ask = (from: string, command: string, args: any) => unknown;
const host = (() => {
  try {
    return (window.parent as unknown as { designHost?: Ask }).designHost;
  } catch {
    return undefined;
  }
})();
if (kind) {
  const w = window as any;
  if (kind === "desktop")
    w.zeroluxDesktop = {
      profileId: "p",
      windowId: "main",
      instanceId: "design",
      kernelUrl: location.origin,
      platform: "macos",
    };
  if (kind === "tray") w.zeroluxTray = { platform: "macos" };
  if (kind === "pill") w.zeroluxPill = { platform: "macos" };
  const heard = new Map<string, number>();
  const callbacks = new Map<number, (event: unknown) => void>();
  let next = 1;
  /** What the app tells this page. */
  w.designTell = (event: string, payload: unknown) =>
    callbacks.get(heard.get(event)!)?.({ event, id: 1, payload });
  // The app holds the voice line's key for every app: also while this page has the keyboard.
  for (const type of ["keydown", "keyup"] as const)
    addEventListener(
      type,
      (event) => {
        if (event.code !== "Space" || !(event.altKey && event.shiftKey))
          if (type === "keydown" || event.code !== "Space") return;
        if (type === "keydown") event.preventDefault();
        if (!event.repeat) host?.(kind, "key", { down: type === "keydown" });
      },
      true,
    );
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  w.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: kind },
      currentWebview: { windowLabel: kind, label: kind },
    },
    transformCallback(callback: (event: unknown) => void) {
      callbacks.set(next, callback);
      return next++;
    },
    unregisterCallback(id: number) {
      callbacks.delete(id);
    },
    async invoke(command: string, args: any) {
      if (command === "plugin:event|listen") {
        heard.set(args.event, args.handler);
        host?.(kind, "listening", args.event);
        return args.handler;
      }
      if (command.startsWith("plugin:")) return null;
      const said = await host?.(kind, command, args);
      if (said !== undefined) return said;
      if (/credential/.test(command)) return "design";
      if (command.startsWith("menu_") || command === "desktop_workspaces")
        return [];
      if (command === "tray_workspaces")
        return [
          {
            profile: "p",
            workspace: "design",
            name: "ZeroLux HQ",
            kernel: location.origin,
            active: true,
          },
        ];
      if (command === "voice_line") return {};
      return null;
    },
  };
}

// A microphone and a voice that need nobody's: what it hears is a wave, what it says lasts as
// long as its words.
const wave = () =>
  Math.abs(Math.sin(Date.now() / 180) * Math.sin(Date.now() / 67));
Object.defineProperty(navigator, "mediaDevices", {
  configurable: true,
  value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
});
class Recorder {
  state = "inactive";
  mimeType = "audio/webm";
  onstop?: () => void;
  ondataavailable?: (event: { data: Blob }) => void;
  constructor(readonly stream: unknown) {}
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["words"]) });
    setTimeout(() => this.onstop?.(), 20);
  }
}
class Context {
  createAnalyser() {
    return {
      fftSize: 1024,
      getFloatTimeDomainData: (samples: Float32Array) =>
        samples.fill(0.02 + wave() * 0.22),
    };
  }
  createMediaStreamSource() {
    return { connect() {} };
  }
  async close() {}
}
(window as any).MediaRecorder = Recorder;
(window as any).AudioContext = Context;
let lasts = 3000;
/** How long the next thing read lasts. */
export const readFor = (text: string) => {
  lasts = Math.min(14_000, 1200 + text.length * 55);
  return lasts / 1000;
};
(window as any).Audio = class {
  onended?: () => void;
  onerror?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  async play() {
    this.timer = setTimeout(() => this.onended?.(), lasts);
  }
  pause() {
    clearTimeout(this.timer);
  }
};
