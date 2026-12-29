import { LegendList } from "@legendapp/list/react-native";
import { useRouter } from "expo-router";
import type { Href } from "expo-router";
import {
  BotIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleIcon,
  FileTextIcon,
  SquareIcon,
  SquareTerminalIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import type { ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";
import { Switch } from "@/components/switch";
import { useCSSVariable } from "uniwind";
import {
  holdsAny,
  backgroundState,
  folderName,
  harnessLabels,
  rowTime,
  sessionName,
  subagentName,
  tokenCount,
  usdCost,
  useBackgroundCommands,
} from "@zerolux/chat";
import type {
  ChatSession,
  HarnessNow,
  HarnessServer,
  PlanStep,
  ProducedFile,
  SessionTab,
  SessionUsage,
  Subagent,
} from "@zerolux/chat";
import { ChoicePill } from "@/components/action-menu";
import { FieldScroll } from "@/components/field-scroll";
import { Face } from "@/components/list-row";
import { StateMark } from "@/components/state-mark";
import { Icon } from "@/components/ui-icon";
import { Button } from "@/components/ui/button";
import { mirror } from "@/src/direction";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "@/src/kernel";
import { useAccess } from "@/src/me";

function Part({
  title,
  note,
  act,
  children,
}: {
  title: string;
  note?: ReactNode;
  act?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <View
      className={cn(
        "gap-0.5 px-5 pt-3.5",
        children !== undefined && "border-b border-border pb-3.5",
      )}
    >
      <View className="min-h-8 flex-row items-center gap-2">
        <Text accessibilityRole="header" className="text-[13.5px] text-faint">
          {title}
        </Text>
        {note !== undefined && note !== null ? (
          <Text className="text-[13.5px] text-faint">{note}</Text>
        ) : null}
        <View className="flex-1" />
        {act}
      </View>
      {children}
    </View>
  );
}

/** One line: what it is, what it says, and what can be done with it. */
function Line({
  mark,
  title,
  mono,
  note,
  end,
  onPress,
}: {
  mark?: ReactNode;
  title: string;
  mono?: boolean;
  note?: string;
  end?: ReactNode;
  onPress?: () => void;
}) {
  return (
    <View className="flex-row items-center gap-3">
      <Pressable
        disabled={!onPress}
        accessibilityState={onPress ? undefined : { disabled: true }}
        accessibilityRole={onPress ? "button" : undefined}
        onPress={onPress}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-3 active:opacity-60"
      >
        {mark ? <View className="w-6 items-center">{mark}</View> : null}
        <View className="min-w-0 flex-1">
          <Text
            numberOfLines={1}
            className={cn("text-[15.5px]", mono && "font-mono text-[13.5px]")}
          >
            {title}
          </Text>
          {note ? (
            <Text numberOfLines={1} className="text-[13.5px] text-faint">
              {note}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {end}
    </View>
  );
}

/** A part folded to a line, with what it holds under it. */
function Folded({
  title,
  note,
  loud,
  children,
}: {
  title: string;
  note: string;
  loud?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const faint = String(useCSSVariable("--color-faint"));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          void Haptics.selectionAsync();
          setOpen(!open);
        }}
        className="min-h-11 flex-row items-center gap-3 active:opacity-60"
      >
        <Text className="flex-1 text-[15.5px]">{title}</Text>
        <Text
          className={cn(
            "text-[14px] shrink text-faint",
            loud && "text-attention",
          )}
        >
          {note}
        </Text>
        <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
          <ChevronRightIcon
            style={open ? undefined : mirror}
            color={faint}
            size={16}
            strokeWidth={1.9}
          />
        </View>
      </Pressable>
      {open ? <View className="pb-2 pl-3">{children}</View> : null}
    </>
  );
}

const inks = [
  "bg-foreground/85",
  "bg-foreground/60",
  "bg-foreground/42",
  "bg-foreground/30",
  "bg-foreground/20",
  "bg-foreground/14",
];

/** What fills its context, each part as long as it is. */
function Context({
  usage,
  harness,
  compact,
}: {
  usage: SessionUsage | null;
  harness: HarnessNow;
  compact?: () => void;
}) {
  const parts = harness.state?.context ?? [];
  const named = parts.filter((part) => part.kind === "used");
  // Not every harness says what fills it: then only how full it is.
  const used = named.length
    ? named
    : [{ name: "Used", tokens: usage?.context_tokens ?? 0 }];
  const total =
    usage?.context_window ?? parts.reduce((sum, part) => sum + part.tokens, 0);
  if (!total) return null;
  return (
    <Part
      title="Context"
      note={`${tokenCount(usage?.context_tokens ?? 0)} of ${tokenCount(total)}`}
      act={
        compact ? (
          <Button size="sm" variant="outline" onPress={compact}>
            <Text>Compact</Text>
          </Button>
        ) : undefined
      }
    >
      <View className="mt-1.5 mb-2 h-2 flex-row gap-0.5 overflow-hidden rounded-full bg-foreground/7">
        {used.map((part, i) => (
          <View
            key={part.name}
            style={{ width: `${(part.tokens / total) * 100}%` }}
            className={cn("h-full rounded-[1px]", inks[i % inks.length])}
          />
        ))}
      </View>
      <View className="flex-row flex-wrap">
        {named.map((part, i) => (
          <View
            key={part.name}
            className="min-h-7 w-1/2 flex-row items-center gap-2 pr-4"
          >
            <View
              className={cn("size-2 rounded-[2px]", inks[i % inks.length])}
            />
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 text-[13.5px] text-muted-foreground"
            >
              {part.name}
            </Text>
            <Text className="text-[13.5px] text-faint">
              {tokenCount(part.tokens)}
            </Text>
          </View>
        ))}
      </View>
    </Part>
  );
}

const serverNotes: Record<HarnessServer["status"], string | undefined> = {
  connected: undefined,
  "needs-auth": "Signed out",
  failed: "Not answering",
  off: "Off",
  starting: "Starting",
};

function Server({
  server,
  harness,
}: {
  server: HarnessServer;
  harness: HarnessNow;
}) {
  const act = (label: string, to: "sign-in" | "again") => (
    <Button
      size="sm"
      variant="outline"
      onPress={() =>
        // Its sign-in goes on in a page of its own, where its harness has one.
        void harness.change({ server: server.name, to }).then((now) => {
          const url = now?.servers.find((one) => one.name === server.name)?.url;
          if (url) void Linking.openURL(url);
        })
      }
    >
      <Text>{label}</Text>
    </Button>
  );
  return (
    <Line
      mark={
        <View
          className={cn(
            "size-2 rounded-full bg-foreground/20",
            server.status === "connected" && "bg-agent",
            server.status === "needs-auth" && "bg-human",
            server.status === "failed" && "bg-destructive",
          )}
        />
      }
      title={server.name}
      note={
        server.error ??
        (server.status === "connected"
          ? `${server.tools} tools`
          : serverNotes[server.status])
      }
      end={
        <>
          {server.status === "needs-auth" && server.can.includes("sign-in")
            ? act("Sign in", "sign-in")
            : null}
          {server.status === "failed" && server.can.includes("again")
            ? act("Try again", "again")
            : null}
          {server.can.includes("switch") ? (
            <Switch
              accessibilityLabel={server.name}
              value={server.status !== "off"}
              onValueChange={(on) =>
                void harness.change({
                  server: server.name,
                  to: on ? "on" : "off",
                })
              }
            />
          ) : null}
        </>
      }
    />
  );
}

const Fact = ({ label, children }: { label: string; children: string }) => (
  <View className="min-h-9 flex-row items-baseline gap-3">
    <Text className="w-24 text-[14.5px] text-faint">{label}</Text>
    <Text className="min-w-0 flex-1 text-[14.5px]">{children}</Text>
  </View>
);

/**
 * All a session is, in one sheet: what it is doing and has running, what fills its context,
 * what it can call, how it works and what it does by itself. Its other views open from here.
 */
export function SessionOverview({
  session,
  made,
  plan,
  usage,
  harness,
  subagents = [],
  tabs,
  openTab,
  invoke,
  compact,
  go,
  automations,
  own,
}: {
  session: ChatSession;
  made: ProducedFile[];
  plan: PlanStep[] | undefined;
  usage: SessionUsage | null;
  harness: HarnessNow;
  subagents?: Subagent[];
  /** Its other views: files, terminal, what extensions add. */
  tabs: SessionTab[];
  openTab: (tab: SessionTab) => void;
  /** Puts a command in its box, ready for what goes with it. */
  invoke: (command: string) => void;
  compact?: () => void;
  go: (href: Href) => void;
  /** Its goal, what it does by itself. */
  automations?: ReactNode;
  /** Its title, its budget, with whom it is shared. */
  own?: ReactNode;
}) {
  const { chat, actors, url, hosts } = useSession();
  const router = useRouter();
  const access = useAccess(session);
  const [muted, faint, live] = useCSSVariable([
    "--color-muted-foreground",
    "--color-faint",
    "--color-agent",
  ]).map(String);
  const background = useBackgroundCommands(
    access.read ? session.id : undefined,
    url,
  );
  const commands = background.commands ?? [];
  const delegates = chat.sessions.filter(
    (one) => one.parent_session_id === session.id,
  );
  const by = chat.sessions.find((one) => one.id === session.parent_session_id);
  const agent = actors.find((a) => a.id === session.actor_id);
  const computer = hosts.hosts?.find((h) => h.id === session.host_id);
  const { state } = harness;
  const steps = plan ?? [];
  const done = steps.filter((step) => step.status === "done").length;
  // What its harness has going on beside its work, and the folders it takes at its next start.
  const beside = state?.beside ?? [];
  const waiting =
    state?.later?.flatMap((one) =>
      "folder" in one ? [`${one.folder}, from its next start`] : [],
    ) ?? [];
  const running =
    commands.filter((one) => one.status === "running").length +
    beside.length +
    subagents.length;
  const out = state?.servers.filter((s) => s.status === "needs-auth") ?? [];
  const lost = state?.servers.filter((s) => s.status === "failed") ?? [];
  const skills = state?.skills.filter((one) => one.on) ?? [];
  const ways = state?.ways.filter((way) => !way.near) ?? [];
  const glyph = (Glyph: LucideIcon) => (
    <Glyph color={muted} size={18} strokeWidth={1.7} />
  );
  const entries = [
    ...commands.map((command) => ({
      key: `commands:${command.id}`,
      render: () => (
        <Line
          mark={glyph(SquareTerminalIcon)}
          title={command.command}
          mono
          note={backgroundState(command, Date.now())}
          onPress={() =>
            go({
              pathname: "/background-command/[id]",
              params: { id: command.id, session: session.id },
            })
          }
          end={
            access.write && command.status === "running" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Stop ${command.command}`}
                hitSlop={8}
                onPress={() => void background.stop(command.id)}
                className="size-9 items-center justify-center rounded-full active:bg-accent"
              >
                <SquareIcon color={muted} size={15} strokeWidth={2} />
              </Pressable>
            ) : null
          }
        />
      ),
    })),
    ...beside.map((one) => ({
      key: `beside:${one.id}`,
      render: () => (
        <Line
          mark={glyph(SquareTerminalIcon)}
          title={one.name}
          end={
            access.write ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Stop ${one.name}`}
                hitSlop={8}
                onPress={() => void harness.change({ stop: one.id })}
                className="size-9 items-center justify-center rounded-full active:bg-accent"
              >
                <SquareIcon color={muted} size={15} strokeWidth={2} />
              </Pressable>
            ) : null
          }
        />
      ),
    })),
    ...subagents.map((one) => ({
      key: `subagents:${one.id}`,
      render: () => (
        <Line
          mark={glyph(BotIcon)}
          title={subagentName(one)}
          note={
            one.description !== subagentName(one)
              ? (one.description ?? undefined)
              : undefined
          }
          onPress={() =>
            go({
              pathname: "/subagent/[id]",
              params: { id: session.id, agent: one.id },
            })
          }
        />
      ),
    })),
    ...delegates.map((one) => ({
      key: `delegates:${one.id}`,
      render: () => {
        const agent = actors.find((a) => a.id === one.actor_id);
        return (
          <Line
            mark={
              <Face
                size="sm"
                face={
                  agent
                    ? { kind: "actor", actor: agent }
                    : { kind: "harness", harness: one.harness }
                }
              />
            }
            title={one.title || sessionName(one, actors)}
            note={
              one.activity === "working"
                ? "Working"
                : one.output_at
                  ? rowTime(one.output_at)
                  : undefined
            }
            onPress={() => go(`/session/${one.id}`)}
          />
        );
      },
    })),
  ];
  return (
    <LegendList
      style={{ flex: 1 }}
      data={entries}
      renderScrollComponent={(props) => <FieldScroll {...props} />}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: 48 }}
      estimatedItemSize={46}
      keyExtractor={(item) => item.key}
      ListHeaderComponent={
        <>
          <View className="flex-row flex-wrap gap-2 border-b border-border px-5 pt-1 pb-4">
            {tabs.map((tab) => (
              <Pressable
                key={tab.key}
                accessibilityRole="button"
                onPress={() => openTab(tab)}
                className="min-h-10 max-w-full flex-row items-center gap-2 rounded-full bg-foreground/6 px-3.5 active:bg-foreground/12"
              >
                <Icon name={tab.icon} size={17} />
                <Text className="shrink text-[14.5px]">{tab.title}</Text>
                {tab.count ? (
                  <Text className="text-[13.5px] text-faint">{tab.count}</Text>
                ) : null}
              </Pressable>
            ))}
          </View>
          {steps.length ? (
            <Part title="Plan" note={`${done} of ${steps.length}`}>
              {steps.map((step, i) => (
                <View key={i} className="min-h-9 flex-row items-center gap-3">
                  <View className="w-6 items-center">
                    {step.status === "active" ? (
                      <StateMark state="running" size={16} />
                    ) : step.status === "done" ? (
                      <CheckIcon color={live} size={16} strokeWidth={2.2} />
                    ) : (
                      <CircleIcon color={faint} size={14} strokeWidth={1.8} />
                    )}
                  </View>
                  <Text
                    className={cn(
                      "min-w-0 flex-1 text-[15px] leading-5",
                      step.status === "done" && "text-muted-foreground",
                    )}
                  >
                    {step.text}
                  </Text>
                </View>
              ))}
            </Part>
          ) : null}

          {entries.length ? (
            <Part title="Running" note={running || undefined} />
          ) : null}
        </>
      }
      renderItem={({ item }) => (
        <View className="px-5 pt-0.5">{item.render()}</View>
      )}
      ListFooterComponent={
        <>
          {entries.length ? (
            <View className="border-b border-border pb-3.5" />
          ) : null}
          {made.length ? (
            <Part title="Files it wrote" note={made.length}>
              {made.slice(0, 6).map((file) => (
                <Line
                  key={file.path}
                  mark={glyph(FileTextIcon)}
                  title={file.path.split("/").at(-1)!}
                  note={file.path.split("/").slice(0, -1).join("/")}
                  onPress={() => go(`/produced/${session.id}`)}
                />
              ))}
            </Part>
          ) : null}
          <Context usage={usage} harness={harness} compact={compact} />
          {state && holdsAny(state) ? (
            <Part title="What it can use">
              {state.servers.length ? (
                <Folded
                  title="MCP servers"
                  loud={out.length + lost.length > 0}
                  note={
                    out.length
                      ? `${out.length} signed out`
                      : lost.length
                        ? `${lost.length} not answering`
                        : String(state.servers.length)
                  }
                >
                  {state.servers.map((server) => (
                    <Server
                      key={server.name}
                      server={server}
                      harness={harness}
                    />
                  ))}
                </Folded>
              ) : null}
              {state.skills.length ? (
                <Folded
                  title="Skills"
                  note={
                    skills.length === state.skills.length
                      ? String(skills.length)
                      : `${skills.length} of ${state.skills.length}`
                  }
                >
                  {state.skills.map((skill) => (
                    <Line
                      key={skill.name}
                      title={skill.name}
                      note={skill.about}
                      onPress={
                        skill.on && access.write
                          ? () =>
                              invoke(
                                `${session.harness === "codex" ? "$" : session.harness === "pi" ? "/skill:" : "/"}${skill.name} `,
                              )
                          : undefined
                      }
                      end={
                        skill.fixed ? null : (
                          <Switch
                            accessibilityLabel={skill.name}
                            value={skill.on}
                            onValueChange={(on) =>
                              void harness.change({ skill: skill.name, on })
                            }
                          />
                        )
                      }
                    />
                  ))}
                </Folded>
              ) : null}
              {state.agents.length ? (
                <Folded title="Subagents" note={String(state.agents.length)}>
                  {state.agents.map((one) => (
                    <Line key={one.name} title={one.name} note={one.about} />
                  ))}
                </Folded>
              ) : null}
              {state.memory.length ? (
                <Folded title="Instructions" note={String(state.memory.length)}>
                  {state.memory.map((file) => (
                    <Line
                      key={file.path}
                      mono
                      title={file.path}
                      note={
                        file.tokens === undefined
                          ? undefined
                          : `${tokenCount(file.tokens)} tokens`
                      }
                    />
                  ))}
                </Folded>
              ) : null}
              {state.hooks.length ? (
                <Folded title="Hooks" note={String(state.hooks.length)}>
                  {state.hooks.map((hook) => (
                    <Line
                      key={hook.when + hook.command}
                      mono
                      title={hook.command}
                      note={hook.when}
                    />
                  ))}
                </Folded>
              ) : null}
            </Part>
          ) : null}
          {ways.length ? (
            <Part title="How it works">
              {ways.map((way) => (
                <View
                  key={way.key}
                  className="min-h-12 flex-row items-center gap-3"
                >
                  <View className="min-w-0 flex-1">
                    <Text className="text-[15.5px]">{way.label}</Text>
                    <Text
                      numberOfLines={2}
                      className="text-[13.5px] leading-[18px] text-faint"
                    >
                      {way.about}
                    </Text>
                  </View>
                  {way.options ? (
                    <ChoicePill
                      label={way.label}
                      value={
                        way.options[String(way.value)] ?? String(way.value)
                      }
                      items={Object.entries(way.options).map(
                        ([value, title]) => ({
                          title,
                          checked: value === String(way.value),
                          onPress: () =>
                            void harness.change({ way: way.key, value }),
                        }),
                      )}
                    />
                  ) : (
                    <Switch
                      accessibilityLabel={way.label}
                      value={way.value === true}
                      onValueChange={(value) =>
                        void harness.change({ way: way.key, value })
                      }
                    />
                  )}
                </View>
              ))}
            </Part>
          ) : null}
          {automations}
          <Part title="Session">
            {agent ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => go(`/member/${agent.id}`)}
                className="active:opacity-60"
              >
                <Fact label="Agent">{agent.name}</Fact>
              </Pressable>
            ) : null}
            <Fact label="Harness">
              {`${harnessLabels[session.harness]}${state ? ` ${state.version}` : ""}`}
            </Fact>
            <Fact label="Folder">
              {[session.workspace, ...(state?.folders ?? []), ...waiting].join(
                "\n",
              )}
            </Fact>
            {computer ? (
              <Fact label="Computer">
                {`${computer.name}${computer.online ? "" : ", offline"}`}
              </Fact>
            ) : null}
            {usage?.total_tokens != null ? (
              <Fact label="Used">
                {`${tokenCount(usage.total_tokens)} tokens${usage.cost_usd != null ? `, ${usdCost(usage.cost_usd)}` : ""}`}
              </Fact>
            ) : null}
            {by ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(`/session/${by.id}`)}
                className="active:opacity-60"
              >
                <Fact label="Started by">
                  {by.title || folderName(by.workspace)}
                </Fact>
              </Pressable>
            ) : null}
            {own}
          </Part>
        </>
      }
    />
  );
}
