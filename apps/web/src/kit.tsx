import { Component, Suspense, lazy, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { setKernelFetch } from "@zerolux/chat";
import type { Actor, UiPiece } from "@zerolux/chat";
import { UiSpace } from "@zerolux/ui/host";
import themes from "@zerolux/theme/themes.json";
import KitMail, { ATLAS, MAYA } from "./kit-mail";
import { KitShell } from "./kit-shell";
import { UiActors } from "./native-ui";
import { Toaster } from "./native-toast";
import { useTheme } from "./theme";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

// The gallery reaches no kernel: every request is answered here, with nothing.
setKernelFetch(async (url) =>
  String(url).endsWith("/actions")
    ? Response.json({ actions: [] })
    : Response.json(
        { error: "The kit gallery reaches no kernel" },
        { status: 503 },
      ),
);

const KitCalendar = lazy(() => import("./kit-calendar"));

const actor = (id: string, name: string, kind: Actor["kind"]): Actor => ({
  id,
  name,
  kind,
  owner_id: null,
  invited_by: null,
  harness: null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  archived: false,
  created_at: Date.UTC(2026, 11, 1),
});
const ACTORS: Actor[] = [
  actor("kit-person-ines", "Ines", "human"),
  actor(MAYA, "Maya", "agent"),
  actor(ATLAS, "Atlas", "agent"),
];
const PIECE: UiPiece = {
  extension: "kit.gallery",
  space: "page",
  name: "gallery",
  title: "Kit",
  view: { kind: "native", entry: "" },
};
const nothing = async () => {};

/** A screen that is not there yet, or broke, says so in its place. */
class Holding extends Component<{ children: ReactNode }, { broken?: string }> {
  state: { broken?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { broken: String(error) };
  }
  render() {
    return this.state.broken ? (
      <p className="m-auto text-sm text-muted-foreground">
        The calendar screen is not ready: {this.state.broken}
      </p>
    ) : (
      this.props.children
    );
  }
}

/** Whether the window is as narrow as a phone. */
function useNarrow() {
  const query = "(max-width: 640px)";
  const [narrow, setNarrow] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const change = () => setNarrow(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, []);
  return narrow;
}

/**
 * The kit's gallery, for development only: screens on made-up data drawn with `@zerolux/ui`,
 * in any theme and light. Its address says what to show, for screenshots:
 * `/kit?screen=mail&theme=signal&light=dark&tab=all&open=m6&bare`; `&shell` shows
 * it in the app's layout, as an extension's page.
 */
export default function Kit() {
  const asked = new URLSearchParams(location.search);
  const { theme, resolved, chooseTheme, chooseLight } = useTheme();
  const [screen, setScreen] = useState(asked.get("screen") ?? "mail");
  const narrow = useNarrow();
  useEffect(() => {
    const named = asked.get("theme");
    const light = asked.get("light");
    if (named) chooseTheme(named);
    if (light === "light" || light === "dark") chooseLight(light);
    // Once, from the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const opened = asked.get("open");
  // `shell`: the screen as the app mounts an extension's page, its list in the first column.
  const shelled = asked.has("shell");
  const drawn =
    screen === "calendar" ? (
      <Holding>
        <Suspense fallback={null}>
          <KitCalendar />
        </Suspense>
      </Holding>
    ) : (
      <KitMail
        open={opened === "none" ? null : (opened ?? "m1")}
        tab={asked.get("tab") ?? "unread"}
      />
    );
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      {!asked.has("bare") && (
        <header className="flex h-11 shrink-0 items-center gap-3 border-b px-3">
          <span className="font-mono text-[11px] tracking-wider text-faint uppercase">
            Kit
          </span>
          <Tabs
            value={screen}
            onValueChange={(next) => setScreen(String(next))}
          >
            <TabsList>
              <TabsTrigger value="mail">Mail</TabsTrigger>
              <TabsTrigger value="calendar">Calendar</TabsTrigger>
            </TabsList>
          </Tabs>
          <span className="flex-1" />
          <NativeSelect
            aria-label="Theme"
            value={theme}
            onChange={(event) => chooseTheme(event.target.value)}
            className="w-32"
          >
            {themes.themes.map((one) => (
              <NativeSelectOption key={one.id} value={one.id}>
                {one.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Tabs
            value={resolved}
            onValueChange={(next) => chooseLight(next as "light" | "dark")}
          >
            <TabsList>
              <TabsTrigger value="light">Light</TabsTrigger>
              <TabsTrigger value="dark">Dark</TabsTrigger>
            </TabsList>
          </Tabs>
        </header>
      )}
      <UiSpace
        piece={PIECE}
        context={{}}
        kernel="http://kit.invalid"
        save={nothing}
        open={nothing}
        copy={nothing}
        chooseChat={async () => null}
        go={() => {}}
        actors={ACTORS}
        compact={narrow}
      >
        <UiActors.Provider value={ACTORS}>
          <main className="flex min-h-0 flex-1">
            {shelled ? (
              <KitShell key={screen} screen={screen}>
                {drawn}
              </KitShell>
            ) : (
              drawn
            )}
          </main>
        </UiActors.Provider>
      </UiSpace>
      <Toaster />
    </div>
  );
}
