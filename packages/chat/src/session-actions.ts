import type { ChatSession, SessionShare } from "./chat";
import { pieceKey } from "./extension-ui";
import type { UiPiece } from "./extension-ui";
import { shareChoice, sharedAs, shareLabels } from "./people";
import type { ShareChoice } from "./people";
import { densityLabels } from "./session-events";
import type { Density } from "./session-events";
import { voiceModeLabels } from "./voice-queue";
import type { VoiceMode } from "./voice-queue";

/** A tab of a session's panel: its own views, an extension's panel, or About. */
export type SessionTabKey =
  | "files"
  | "terminal"
  | "background"
  | "produced"
  | "about"
  /** An extension's panel: `ext:<extension>/<name>`. */
  | `ext:${string}`;

export interface SessionTab {
  key: SessionTabKey;
  title: string;
  /** A Lucide icon's name. */
  icon: string;
  /** What it counts for the session now: 0 for nothing. */
  count: number;
  /** How its count reads: the agent's work running now, or what there is, quietly. */
  tone: "agent" | "muted";
  /** The extension's panel it shows. */
  piece?: UiPiece;
}

export const pieceTab = (piece: Pick<UiPiece, "extension" | "name">) =>
  `ext:${pieceKey(piece)}` as const;

/**
 * The tabs of a session's panel, in their order: Files, Terminal, Background, Produced, the
 * extensions' panels in theirs, About last. Each is there for those it is for: Terminal for
 * whoever may write to the session, the others but About for whoever may follow it.
 */
export function sessionTabs({
  access,
  pieces,
  counts,
  running,
  made,
}: {
  access: { read: boolean; write: boolean };
  pieces: UiPiece[];
  /** What each piece counts, by `pieceKey`. */
  counts: Record<string, number>;
  /** Its background commands running now. */
  running: number;
  /** The files its agent's own tools wrote or changed. */
  made: number;
}): SessionTab[] {
  const tab = (
    key: SessionTabKey,
    title: string,
    icon: string,
    count = 0,
    tone: SessionTab["tone"] = "muted",
  ): SessionTab => ({ key, title, icon, count, tone });
  return [
    ...(access.read
      ? [
          tab("files", "Files", "file-search"),
          ...(access.write
            ? [tab("terminal", "Terminal", "square-terminal")]
            : []),
          tab("background", "Background", "activity", running, "agent"),
          tab("produced", "Produced", "package-check", made),
          // What an extension counts is there to see, and asks nothing of anyone.
          ...pieces.map((piece) => ({
            ...tab(
              pieceTab(piece),
              piece.title,
              piece.icon ?? "puzzle",
              counts[pieceKey(piece)] ?? 0,
            ),
            piece,
          })),
        ]
      : []),
    tab("about", "About", "info"),
  ];
}

/** A line of a session's menu, as both apps' menus take it. */
export type SessionMenuEntry = SessionMenuItem | { divider: true };
export interface SessionMenuItem {
  title: string;
  icon?: string;
  tone?: "danger";
  checked?: boolean;
  onPress?: () => void;
  items?: SessionMenuItem[];
}

/** What a session's menu does: each app's own way of doing it. */
export interface SessionMenuActions {
  /** Opens the session, where its menu shows outside it. */
  open?: () => void;
  rename: () => void;
  update: (changes: {
    pinned?: boolean;
    archived?: boolean;
    shared?: SessionShare;
  }) => void;
  /**
   * Its agent's main session, where the agent's chats go: whether it is this one, and how it
   * becomes it. For a session of one's own agent.
   */
  main?: { is: boolean; make: () => void };
  fork: () => void;
  /** A side question, in a fork: where the app asks it. */
  ask?: () => void;
  /** Its command for a terminal: on its person's own computer. */
  continueThere?: () => void;
  density: Density;
  setDensity: (density: Density) => void;
  /** What the voice line reads of it, on this device. */
  readAloud?: { mode: VoiceMode; set: (mode: VoiceMode) => void };
}

/**
 * Everything that can be done with a session, as one menu: its "…", a right click or a long
 * press on it, and ⌘K. Its person organizes, shares and forks it; everyone chooses how much of
 * its work shows and what of it is read aloud. A session is never stopped by hand: writing to
 * it goes on in it, and the turn it works on is interrupted from its box.
 */
export function sessionMenu(
  session: ChatSession,
  access: { mine: boolean; write: boolean },
  act: SessionMenuActions,
): SessionMenuEntry[] {
  const groups: SessionMenuItem[][] = [
    act.open
      ? [{ title: "Open", icon: "panel-right-open", onPress: act.open }]
      : [],
    access.mine
      ? [
          { title: "Rename", icon: "pencil", onPress: act.rename },
          {
            title: session.pinned_at ? "Unpin" : "Pin",
            icon: session.pinned_at ? "pin-off" : "pin",
            onPress: () => act.update({ pinned: !session.pinned_at }),
          },
          {
            title: session.archived_at ? "Unarchive" : "Archive",
            icon: session.archived_at ? "archive-restore" : "archive",
            onPress: () => act.update({ archived: !session.archived_at }),
          },
          // One put away, or working for another session, takes no chats.
          ...(act.main &&
          session.actor_id &&
          !session.archived_at &&
          !session.parent_session_id
            ? [
                {
                  title: act.main.is ? "Main session" : "Make main session",
                  icon: "star",
                  checked: act.main.is,
                  onPress: act.main.is ? undefined : act.main.make,
                },
              ]
            : []),
          {
            title: "Share",
            icon: "users",
            items: (Object.entries(shareLabels) as [ShareChoice, string][]).map(
              ([choice, title]) => ({
                title,
                checked: shareChoice(session.shared) === choice,
                onPress: () => act.update({ shared: sharedAs(choice) }),
              }),
            ),
          },
        ]
      : [],
    access.mine
      ? [
          { title: "Fork", icon: "git-fork", onPress: act.fork },
          ...(act.ask
            ? [
                {
                  title: "Ask on the side…",
                  icon: "message-circle-question",
                  onPress: act.ask,
                },
              ]
            : []),
          ...(act.continueThere
            ? [
                {
                  title: "Continue in terminal…",
                  icon: "square-terminal",
                  onPress: act.continueThere,
                },
              ]
            : []),
        ]
      : [],
    [
      ...(act.readAloud
        ? [
            {
              title: "Read aloud",
              icon: "volume-2",
              items: (
                Object.entries(voiceModeLabels) as [VoiceMode, string][]
              ).map(([mode, title]) => ({
                title,
                checked: act.readAloud!.mode === mode,
                onPress: () => act.readAloud!.set(mode),
              })),
            },
          ]
        : []),
      {
        title: "Density",
        icon: "rows-3",
        items: (Object.entries(densityLabels) as [Density, string][]).map(
          ([density, title]) => ({
            title,
            checked: act.density === density,
            onPress: () => act.setDensity(density),
          }),
        ),
      },
    ],
  ];
  return groups
    .filter((group) => group.length)
    .flatMap((group, at): SessionMenuEntry[] =>
      at ? [{ divider: true }, ...group] : group,
    );
}
