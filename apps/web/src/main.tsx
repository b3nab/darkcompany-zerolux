import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Guard } from "./guard";
import { MotionSettings } from "./motion";
import { preloadRenderer } from "./components/message-text";
import { keepDraftsIn, keepHomesIn, lookWith } from "@zerolux/chat";
import { WorkspaceRoot } from "./instance";
import { desktopConnection, reportPages } from "./desktop";
import { useDesktopNotices } from "./desktop-notices";
import { startTheme } from "./theme";
import { trayPanel } from "./tray";
import { TrayPanel } from "./TrayPanel";
import { voicePill, VoicePill } from "./VoicePill";

if (desktopConnection() || trayPanel()) useDesktopNotices();
startTheme();
// Unsent messages survive a reload, in this browser only.
const DRAFTS = "zerolux-drafts";
try {
  const restored = window.zeroluxRestoredDrafts;
  delete window.zeroluxRestoredDrafts;
  keepDraftsIn(
    restored ?? JSON.parse(localStorage.getItem(DRAFTS) ?? "{}"),
    // A write the browser refuses, as when its storage is full, is told: the drafts are not
    // kept until one goes through.
    (all) => localStorage.setItem(DRAFTS, JSON.stringify(all)),
  );
} catch {
  // Unreadable or no storage: drafts start empty.
}
// Each workspace's home as last seen here: it opens at once, with what its kernel lacks yet.
const HOMES = "zerolux-homes";
let homes: unknown;
try {
  homes = JSON.parse(localStorage.getItem(HOMES) ?? "{}");
} catch {
  // Unreadable or no storage: they are read from their kernels.
}
keepHomesIn(homes, (all) => localStorage.setItem(HOMES, JSON.stringify(all)));
reportPages();
// A right click opens the app's own menus; the browser's only where text is written or chosen,
// for its Cut, Copy and Paste.
document.addEventListener("contextmenu", (event) => {
  const writing = (event.target as Element | null)?.closest(
    "input, textarea, [contenteditable]:not([contenteditable='false'])",
  );
  if (!writing && window.getSelection()?.isCollapsed !== false)
    event.preventDefault();
});
// What arrives is read only while this page is in view.
lookWith(
  () => document.visibilityState === "visible",
  (changed) => document.addEventListener("visibilitychange", changed),
);

// The desktop's tray panel is a page of its own: it hears every open workspace.
if (trayPanel()) document.documentElement.dataset.tray = "";
// The desktop's voice pill too: it shows the voice line over the other apps.
if (voicePill()) document.documentElement.dataset.pill = "";
// The kit's gallery, in development only: made-up screens, no kernel, no sign-in.
const Kit =
  process.env.NODE_ENV !== "production" && location.pathname === "/kit"
    ? lazy(() => import("./kit"))
    : undefined;
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionSettings>
      <Guard whole>
        {Kit ? (
          <Suspense>
            <Kit />
          </Suspense>
        ) : trayPanel() ? (
          <TrayPanel />
        ) : voicePill() ? (
          <VoicePill />
        ) : (
          <WorkspaceRoot>
            <App />
          </WorkspaceRoot>
        )}
      </Guard>
    </MotionSettings>
  </StrictMode>,
);

// The renderer loads once the page is idle: the chat itself comes first.
if ("requestIdleCallback" in window)
  requestIdleCallback(preloadRenderer, { timeout: 5_000 });
else setTimeout(preloadRenderer, 2_000);
