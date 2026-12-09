import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  WorkspaceManager,
  foundAddress,
  newerDesktopState,
  projectFolder,
} from "./startup";
import type { DesktopState } from "./startup";

const state: DesktopState = {
  revision: 2,
  profiles: [
    {
      id: "profile-a",
      instance_id: "instance-a",
      name: "studio.example",
      source: { kind: "existing", url: "https://studio.example/" },
      running: false,
      start_on_launch: false,
      dataDirectory: null,
      database: null,
      localUrl: null,
    },
    {
      id: "profile-b",
      instance_id: "instance-b",
      name: "This computer",
      source: { kind: "local" },
      running: true,
      start_on_launch: true,
      dataDirectory: "/tmp/aspen/.zerolux",
      database: "/tmp/aspen/.zerolux/zerolux.db",
      localUrl: "http://127.0.0.1:4311/",
    },
  ],
  active: "profile-a",
  kernel: { running: true },
  computers: [],
  ready: true,
  busy: false,
  error: null,
};

test("every ZeroLux the app reaches opens with a click", () => {
  const html = renderToStaticMarkup(<WorkspaceManager initialState={state} />);
  const rows = html.split("<li").slice(1);
  expect(rows).toHaveLength(2);
  // Each row opens its ZeroLux with its first button.
  const opens = (row: string) =>
    !/^[^>]*disabled=""/.test(row.split("<button")[1] ?? "");
  expect(rows.map(opens)).toEqual([true, true]);
});

test("a kernel's data is kept in its project's folder", () => {
  expect(projectFolder("/tmp/aspen/.zerolux")).toBe("/tmp/aspen");
  expect(projectFolder("/tmp/aspen")).toBe("/tmp/aspen");
});

test("a kernel found on the network is reached by its computer's name there, else at its first address, one of IPv4 before one of IPv6", () => {
  const found = {
    id: "instance-c",
    name: "cedar",
    version: "0.0.1",
    scheme: "http",
    host: null,
    port: 4310,
  };
  const addresses = ["fd00::1", "192.0.2.10"];
  expect(foundAddress({ ...found, host: "cedar.local", addresses })).toBe(
    "http://cedar.local:4310",
  );
  expect(foundAddress({ ...found, addresses })).toBe("http://192.0.2.10:4310");
  expect(foundAddress({ ...found, addresses: ["fd00::1"] })).toBe(
    "http://[fd00::1]:4310",
  );
  expect(foundAddress({ ...found, addresses: [] })).toBeUndefined();
});

test("a late initial list cannot replace a newer connection result", () => {
  const early = { ...state, revision: 1, ready: false, profiles: [] };
  expect(newerDesktopState(state, early)).toBe(state);
  expect(newerDesktopState(early, state)).toBe(state);
});

test("errors and names are text, and a failed setup does not present enabled actions", () => {
  const html = renderToStaticMarkup(
    <WorkspaceManager
      initialState={{
        ...state,
        ready: false,
        error: '<script>alert("wrong")</script>',
      }}
    />,
  );
  expect(html).toContain('role="alert"');
  expect(html).not.toContain("<script>");
  expect(html).toContain('disabled=""');
});

test("registry commands are restricted to the packaged manager, not workspace pages", async () => {
  const config = await Bun.file(
    new URL("./src-tauri/tauri.conf.json", import.meta.url),
  ).json();
  const capabilities = config.app.security.capabilities as {
    windows: string[];
    permissions: string[];
    local?: boolean;
    remote?: unknown;
  }[];
  const of = (window: string) =>
    capabilities.find((capability) => capability.windows.includes(window))!;
  expect(capabilities).toHaveLength(4);
  expect(
    capabilities.every((capability) => capability.windows.length === 1),
  ).toBe(true);
  expect(
    capabilities.every((capability) => capability.remote === undefined),
  ).toBe(true);
  expect(of("manager").permissions).toEqual([
    "allow-workspace-action",
    "allow-workspace-adoption-preview",
    // Other computers' kernels on this one's networks, to open or to join.
    "allow-network-kernels",
    "allow-choose-folder",
    "allow-autostart-status",
    "allow-autostart-set",
  ]);
  expect(of("workspace-*").local).toBe(true);
  expect(of("workspace-*").permissions).toEqual([
    "allow-notice-subscribe",
    "allow-notice-unsubscribe",
    "allow-window-control",
    // Web links only, to the system browser: extensions' pages open them too.
    "allow-open-link",
    // Opens the microphone pane when requested; cannot change its permission.
    "allow-open-microphone-settings",
    // A folder chosen in the system's panel: only its path comes back.
    "allow-choose-folder",
    // Its own sign-in only: the desktop finds the connection from the calling window.
    "allow-read-workspace-credential",
    "allow-write-workspace-credential",
    "allow-autostart-status",
    "allow-autostart-set",
    "core:window:allow-start-dragging",
    "core:window:allow-internal-toggle-maximize",
    "core:window:allow-is-fullscreen",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    // The page's own notifications: shown and asked for, nothing else of the plugin.
    "notification:allow-is-permission-granted",
    "notification:allow-request-permission",
    "notification:allow-notify",
    "allow-update-status",
    "allow-update-check",
    "allow-update-channel",
    "allow-update-download",
    "allow-update-install",
    // Its switcher: the workspaces the app knows, and opening one.
    "allow-desktop-workspaces",
    "allow-desktop-switch",
    // That it went to another page: the desktop reads which from its own web view.
    "allow-desktop-page",
    // What an agent's words name on this computer: shown in the Finder; an image, opened.
    "allow-reveal-file",
    "allow-open-image",
    // The app's menu: its commands, the bar's sections, and the window's own menu button.
    "allow-menu-commands",
    "allow-menu-sections",
    "allow-menu-run",
    "allow-menu-popup",
    // Its voice line: its state, its key and its recordings, to the host.
    "allow-voice-line",
  ]);
  // The tray's panel hears every open workspace: their sign-ins are read, never written, and
  // it has no registry or window controls.
  expect(of("tray").local).toBe(true);
  expect(of("tray").permissions).toEqual([
    "allow-notice-subscribe",
    "allow-notice-unsubscribe",
    "allow-tray-workspaces",
    "allow-tray-credential",
    "allow-tray-report",
    "allow-tray-resize",
    "allow-tray-hide",
    "allow-tray-open",
    "allow-tray-new-window",
    "allow-tray-notify",
    "allow-open-link",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "notification:allow-is-permission-granted",
    "notification:allow-request-permission",
    "notification:allow-notify",
    "allow-update-status",
    "allow-update-check",
    "allow-update-channel",
    "allow-update-download",
    "allow-update-install",
  ]);
  // The voice pill only shows the line and records for it: to the line's window, nothing else.
  expect(of("voice-pill").local).toBe(true);
  expect(of("voice-pill").permissions).toEqual([
    "allow-voice-pill",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
  ]);
  expect(config.bundle.macOS.minimumSystemVersion).toBe("14.0");
});
