import { useScreenReader } from "@/src/screen-reader";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Image, Pressable, View } from "react-native";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  EllipsisIcon,
  InfoIcon,
  MessageCircleDashedIcon,
  MessagesSquareIcon,
} from "lucide-react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useCSSVariable } from "uniwind";
import {
  agentMessagePurposes,
  backgroundEnded,
  deliveredMessages,
  errorShown,
  folderName,
  holdsPlace,
  inputPreview,
  isSubagent,
  liveInTools,
  liveToolBlock,
  messageTime,
  plainLine,
  sessionRows,
  spanLabel,
  thoughtLabel,
  toolItems,
  turnLabel,
  useArrivals,
  useInputPictures,
  workPhrase,
  type HarnessNow,
} from "@zerolux/chat";
import type {
  Approval,
  ApprovalItem,
  ChangedFile,
  DeliveredMessage,
  LiveItem,
  SessionBlock,
  SessionRow,
  ToolBlock,
  WorkRow,
} from "@zerolux/chat";
import { Fold } from "@/components/fold";
import { Listen } from "@/components/listen";
import { MessageBody } from "@/components/message-body";
import type { InputBlock, TextBlock } from "@/components/session-fork";
import { useLocalFiles } from "@/components/local-files";
import {
  Counts,
  Elapsed,
  ExploredCalls,
  SubagentCard,
  ToolBody,
  ToolCall,
  ToolRecord,
  Verb,
} from "@/components/tool-call";
import { mirror } from "@/src/direction";
import { Text } from "@/components/ui/text";
import { useNamedAgent } from "@/components/subagents";
import { cn } from "@/lib/utils";
import { Opened, useDensity } from "../src/density";

type ChatTitle = (id: string) => string | undefined;
type Item = SessionBlock | ApprovalItem;
/** A request of the session, drawn where it was made: open while pending, a receipt after. */
type RenderApproval = (approval: Approval) => ReactNode;
/** Actions on a message, the owner's input or the agent's words. */
type InputMenu = (block: InputBlock | TextBlock) => void;

/** When a message was written, under it. */
function Stamp({ time }: { time: string | null }) {
  if (!time) return null;
  return (
    <Text className="text-faint text-[13px]">
      {messageTime(Date.parse(time))}
    </Text>
  );
}
/** The agent with a voice, and the session it writes in. */
/** Where its texts are read from: its session's voice key, and its agent. */
type Voice = { place: string; actorId?: string | null };

/**
 * A session's work, block by block, the same in the Agent Console and in chats: tools run one
 * after another read as one list; work that arrives live slides in. How much shows follows the
 * density: compact keeps the outcome, detailed opens every step.
 */
export function SessionBlocks({
  blocks,
  chatTitle,
  renderApproval,
  working,
}: {
  blocks: Item[];
  chatTitle?: ChatTitle;
  renderApproval?: RenderApproval;
  /** The session works: what it did last goes on. */
  working?: boolean;
}) {
  const fresh = useArrivals(blocks);
  const density = useDensity();
  const [opened] = useState<Opened>(() => new Map());
  const rows = useMemo(
    () => sessionRows(blocks, density, working),
    [blocks, density, working],
  );
  return (
    <Opened value={opened}>
      {rows.map((run) => (
        <SessionRunView
          key={run.key}
          run={run}
          fresh={fresh}
          chatTitle={chatTitle}
          renderApproval={renderApproval}
        />
      ))}
    </Opened>
  );
}

/** The ways taken from an input since it was corrected, where its harness keeps them all. */
function Ways({ at, harness }: { at: number; harness: HarnessNow }) {
  const ink = String(useCSSVariable("--color-muted-foreground"));
  const one = harness.state?.branches?.find((branch) => branch.at === at);
  if (!one) return null;
  const arrow = (label: string, to: number, Sign: typeof ChevronRightIcon) => {
    const off = to < 1 || to > one.of;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: off }}
        disabled={off}
        hitSlop={8}
        onPress={() => void harness.change({ branch: { at: one.at, to } })}
        className={cn(
          "size-7 items-center justify-center rounded-full active:bg-accent",
          off && "opacity-35",
        )}
      >
        <Sign style={mirror} color={ink} size={16} strokeWidth={1.8} />
      </Pressable>
    );
  };
  return (
    <View className="flex-row items-center">
      {arrow("The way before", one.now - 1, ChevronLeftIcon)}
      <Text className="text-[13px] text-muted-foreground tabular-nums">
        {one.now} / {one.of}
      </Text>
      {arrow("The way after", one.now + 1, ChevronRightIcon)}
    </View>
  );
}

/** Slides in what just arrived; what was already there stays put. */
function Arrive({ fresh, children }: { fresh: boolean; children: ReactNode }) {
  return fresh ? (
    <Animated.View entering={FadeInDown.duration(300)}>
      {children}
    </Animated.View>
  ) : (
    children
  );
}

/**
 * One step of a session's work, as the web draws it: what the agent received and wrote open;
 * its reasoning, tools and compactions folded to a line that opens on a tap; a request where
 * it was made.
 */
export function SessionRunView({ run, ...props }: RunProps) {
  const { fresh, chatTitle, renderApproval, live } = props;
  return (
    <Arrive fresh={fresh.has(run.key)}>
      {run.kind === "work" ? (
        <Work work={run} {...props} />
      ) : run.kind === "changes" ? (
        <ChangedFiles files={run.files} />
      ) : run.kind === "tools" ? (
        <View className="overflow-hidden rounded-xl border border-border bg-card">
          <ToolRows
            tools={run.tools}
            fresh={fresh}
            chatTitle={chatTitle}
            live={live}
          />
        </View>
      ) : run.kind === "approval" ? (
        renderApproval?.(run.approval)
      ) : (
        <Block
          block={run}
          chatTitle={chatTitle}
          inputMenu={props.inputMenu}
          harness={props.harness}
          voice={props.voice}
        />
      )}
    </Arrive>
  );
}

interface RunProps {
  run: SessionRow<Item>;
  /** Where a link leads: the work that has it is open. */
  place?: number;
  /** What its tools print now, each in the block of the tool it is `within`. */
  live?: LiveItem[];
  /** The keys of the blocks that just arrived, from `useArrivals`. */
  fresh: ReadonlySet<string>;
  /** The title of the chat an input came from; inputs name it when given. */
  chatTitle?: ChatTitle;
  renderApproval?: RenderApproval;
  inputMenu?: InputMenu;
  /** For who may write to the session: the ways taken from an input, one or another. */
  harness?: HarnessNow;
  /** What the agent writes can be listened to. */
  voice?: Voice;
}

/**
 * Work as one line, as on the web: what is done now while it goes on, then all that was done,
 * with the lines it changed and how much of it failed. It opens on its steps in one card, or,
 * for a turn that ended, on its words with the work between them.
 */
function Work({
  work,
  ...props
}: Omit<RunProps, "run"> & { work: WorkRow<Item> }) {
  const { live, chatTitle, place } = props;
  const named = useNamedAgent();
  const said = workPhrase(
    work,
    live,
    chatTitle,
    (target) => named(target)?.name,
  );
  const { turn, steps, tools } = work;
  // A turn of one stretch of work opens on its steps: there are no words between them.
  const [first] = steps;
  const only =
    turn && steps.length === 1 && first?.kind === "work" ? first : undefined;
  return (
    <Fold
      id={work.key}
      holds={steps.map((step) => step.key)}
      running={place !== undefined && holdsPlace(work, place)}
      summary={(open) => (
        <View className="flex-row items-center gap-2 py-0.5">
          <Chevron open={open} />
          {turn ? (
            <Text className="text-[13.5px] text-faint">{turnLabel(turn)}</Text>
          ) : null}
          <View className="min-w-0 shrink flex-row items-center gap-2">
            <View className={said.subject ? "shrink-0" : "min-w-0 shrink"}>
              <Verb quiet running={said.running}>
                {said.verb}
              </Verb>
            </View>
            {said.subject ? (
              <Text
                numberOfLines={1}
                className="min-w-0 shrink font-mono text-[12.5px] text-faint"
              >
                {said.subject}
              </Text>
            ) : null}
          </View>
          <View className="shrink-0 flex-row items-center gap-2.5">
            {!turn && (said.added > 0 || said.removed > 0) ? (
              <View className="flex-row gap-1.5">
                <Counts added={said.added} removed={said.removed} />
              </View>
            ) : null}
            {said.failed > 0 ? (
              <Text className="font-mono text-[12px] text-destructive">
                {said.failed} failed
              </Text>
            ) : null}
            {said.running && said.tool ? <Elapsed tool={said.tool} /> : null}
            {said.running && tools.length > 1 ? (
              <Text className="font-mono text-[12px] text-faint">
                {tools.length} steps
              </Text>
            ) : null}
          </View>
        </View>
      )}
    >
      {turn && !only ? (
        <View className="mt-2 mb-1 ml-1.5 gap-3 border-l border-border pl-3.5">
          {steps.map((step) => (
            <SessionRunView key={step.key} {...props} run={step} />
          ))}
        </View>
      ) : (
        <WorkCard work={only ?? work} {...props} />
      )}
    </Fold>
  );
}

/** The steps of one stretch of work, each a row of one card: its tools, and what came between. */
function WorkCard({
  work: { steps, tools, active },
  ...props
}: Omit<RunProps, "run"> & { work: WorkRow<Item> }) {
  const { fresh, chatTitle, live = [] } = props;
  const alone = tools.length === 1 ? tools[0]! : undefined;
  // One tool alone opens on what it was given and gave back: its line is already said.
  if (alone && steps.length === 1 && !isSubagent(alone))
    return (
      <View className="mt-1.5 rounded-xl border border-border bg-card px-3 py-2.5">
        <ToolBody
          tool={alone}
          chatTitle={chatTitle}
          live={live.find((item) => item.id === alone.id)}
        />
      </View>
    );
  const printing = active
    ? live.filter((item) => item.kind === "output" && !item.within)
    : [];
  return (
    <View className="mt-1.5 overflow-hidden rounded-xl border border-border bg-card">
      {steps.map((step, i) => (
        <View key={step.key} className={cn(i > 0 && "border-t border-border")}>
          {step.kind === "tools" ? (
            <ToolRows
              tools={step.tools}
              fresh={fresh}
              chatTitle={chatTitle}
              live={live}
              alone={!!alone}
            />
          ) : step.kind === "thinking" ? (
            <ThoughtRow block={step} />
          ) : (
            <View className="px-3 py-2">
              <SessionRunView {...props} run={step} />
            </View>
          )}
        </View>
      ))}
      {printing.map((item) => (
        <View key={`live:${item.id}`} className="border-t border-border">
          <ToolCall
            tool={liveToolBlock(item)}
            chatTitle={chatTitle}
            live={item}
          />
        </View>
      ))}
    </View>
  );
}

/** A thought among the steps of a card: how long, its first line, and all of it once opened. */
function ThoughtRow({
  block,
}: {
  block: Extract<SessionBlock, { kind: "thinking" }>;
}) {
  const faint = String(useCSSVariable("--color-faint"));
  return (
    <Fold
      id={block.key}
      summary={(open) => (
        <View className="flex-row items-center gap-2 px-3 py-2">
          <View className="size-4 items-center justify-center">
            <MessageCircleDashedIcon
              color={faint}
              size={14}
              strokeWidth={1.75}
            />
          </View>
          <Text className="text-[14px] text-faint">{thoughtLabel(block)}</Text>
          <Text
            numberOfLines={1}
            className={cn(
              "min-w-0 flex-1 text-[14px] text-faint italic",
              open && "opacity-0",
            )}
          >
            {block.text.trim().split("\n")[0]}
          </Text>
        </View>
      )}
    >
      <Text
        selectable
        className="border-t border-border px-3 py-2.5 text-[14.5px] text-muted-foreground"
      >
        {block.text}
      </Text>
    </Fold>
  );
}

/** The files a turn changed, each with its lines: they open as any file the session names. */
function ChangedFiles({ files }: { files: ChangedFile[] }) {
  const local = useLocalFiles();
  const [all, setAll] = useState(false);
  const shown = all ? files : files.slice(0, 6);
  return (
    <View className="flex-row flex-wrap gap-2">
      {shown.map(({ path, added, removed }) => (
        <Pressable
          key={path}
          accessibilityRole="button"
          accessibilityLabel={folderName(path)}
          disabled={!local}
          onPress={() => local?.open(path)}
          className="h-9 max-w-full flex-row items-center gap-2 rounded-xl border border-border px-3 active:bg-accent"
        >
          <Text numberOfLines={1} className="shrink text-[14px]">
            {folderName(path)}
          </Text>
          <Counts added={added} removed={removed} />
        </Pressable>
      ))}
      {shown.length < files.length ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAll(true)}
          className="h-9 justify-center rounded-xl px-2 active:bg-accent"
        >
          <Text className="text-[14px] text-faint">
            {files.length - shown.length} more
          </Text>
        </Pressable>
      ) : null}
      {local?.viewer}
    </View>
  );
}

/**
 * Tools as the rows of a card. What a tool prints now shows in its row; what a tool runs that
 * the record does not name, in a row of its own at the end, named as that tool.
 */
function ToolRows({
  tools,
  fresh,
  chatTitle,
  live = [],
  alone,
}: {
  tools: ToolBlock[];
  fresh: ReadonlySet<string>;
  chatTitle?: ChatTitle;
  live?: LiveItem[];
  /** The only one where it stands: opened, there is nothing else to see. */
  alone?: boolean;
}) {
  const items = toolItems(tools);
  const { own, rows } = liveInTools(
    tools,
    live,
    new Set(
      items.flatMap((item) =>
        item.kind === "explored" ? item.tools.map((tool) => tool.id) : [],
      ),
    ),
  );
  return (
    <>
      {items.map((item, i) => (
        <Arrive key={item.key} fresh={fresh.has(item.key)}>
          <View className={cn(i > 0 && "border-t border-border")}>
            {item.kind === "explored" ? (
              <ExploredCalls tools={item.tools} chatTitle={chatTitle} />
            ) : (
              <ToolCall
                tool={item}
                chatTitle={chatTitle}
                live={own.get(item.id)}
                shown={alone}
              />
            )}
          </View>
        </Arrive>
      ))}
      {rows.map(({ item, tool }) => (
        <View key={`live:${item.id}`} className="border-t border-border">
          <ToolCall tool={tool} chatTitle={chatTitle} live={item} />
        </View>
      ))}
    </>
  );
}

function RecordedPictures({ block }: { block: InputBlock }) {
  const pictures = useInputPictures(useContext(ToolRecord), block.at, true);
  return pictures.length ? (
    <View className="flex-row flex-wrap gap-1">
      {pictures.map((pic, i) => (
        <Image
          key={i}
          source={{ uri: `data:${pic.media_type};base64,${pic.data}` }}
          resizeMode="contain"
          className="h-24 w-24 rounded-xl"
        />
      ))}
    </View>
  ) : (
    <Text className="text-[13.5px] text-muted-foreground">
      {block.images} {block.images === 1 ? "image" : "images"}
    </Text>
  );
}

/** Who wrote a chat's message, and the chat it came from, which opens where one can read it. */
function Delivered({
  message,
  chatTitle,
}: {
  message: DeliveredMessage;
  chatTitle?: ChatTitle;
}) {
  const router = useRouter();
  const title = chatTitle?.(message.chat);
  return (
    <View className="flex-row flex-wrap items-baseline gap-x-1.5">
      <Text
        className={cn(
          "text-[13.5px]",
          message.peer ? "font-medium" : "font-semibold",
        )}
      >
        {message.author}
      </Text>
      <Text className="text-faint text-[13px]">in</Text>
      {title ? (
        <Pressable
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => router.push(`/chat/${message.chat}`)}
          className="active:opacity-70"
        >
          <Text className="text-faint underline text-[13px]">{title}</Text>
        </Pressable>
      ) : (
        <Text className="text-faint text-[13px]">{message.title}</Text>
      )}
    </View>
  );
}

/** An input's words: a long one shows its beginning, all of it when asked. */
function InputText({
  text,
  selectable,
}: {
  text: string;
  selectable: boolean;
}) {
  const preview = inputPreview(text);
  const [whole, setWhole] = useState(false);
  return (
    <>
      <Text selectable={selectable} className="text-[15.5px] leading-[21px]">
        {preview && !whole ? `${preview.shown}…` : text}
      </Text>
      {preview ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: whole }}
          onPress={() => setWhole(!whole)}
          hitSlop={8}
        >
          <Text className="text-muted-foreground text-[13px]">
            {whole
              ? "Show less"
              : preview.more
                ? `Show all · ${preview.more.toLocaleString()} more lines`
                : "Show all"}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
}

function Block({
  block,
  chatTitle,
  inputMenu,
  voice,
  harness,
}: {
  block: SessionBlock;
  chatTitle?: ChatTitle;
  inputMenu?: InputMenu;
  harness?: HarnessNow;
  voice?: Voice;
}) {
  const faint = String(useCSSVariable("--color-faint"));
  // Its hold is no element of its own, so each link, button and picture in it can be reached;
  // where the screen is read aloud, a button does what the hold does.
  const reader = useScreenReader();
  const open =
    inputMenu && (block.kind === "input" || block.kind === "text")
      ? () => inputMenu(block)
      : undefined;
  const actions =
    reader && open ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Message actions"
        onPress={open}
        hitSlop={6}
        className="size-7 items-center justify-center rounded-full active:bg-accent"
      >
        <EllipsisIcon color={faint} size={17} />
      </Pressable>
    ) : null;
  switch (block.kind) {
    case "input": {
      // A chat's messages: each by its author and from its chat, which it opens.
      const delivered = block.chat ? deliveredMessages(block.text) : undefined;
      if (delivered)
        return (
          <View className="max-w-[86%] items-end gap-2 self-end">
            {delivered.map((message, i) => (
              <Pressable
                key={i}
                accessible={false}
                onLongPress={open}
                className="gap-1 active:opacity-70 rounded-[20px] bg-foreground/7 px-4 py-2.5"
              >
                <Delivered message={message} chatTitle={chatTitle} />
                {i === 0 && block.images ? (
                  <RecordedPictures block={block} />
                ) : null}
                <InputText text={message.text} selectable={!inputMenu} />
                <View className="flex-row items-center gap-1 self-end">
                  <Stamp time={block.time} />
                  {actions}
                </View>
              </Pressable>
            ))}
          </View>
        );
      // With a menu, a long press opens it, and Copy is there; else the text is selectable.
      return (
        <Pressable
          accessible={false}
          onLongPress={open}
          className="max-w-[86%] items-end gap-1 self-end active:opacity-70"
        >
          <View className="gap-1 rounded-[20px] bg-foreground/7 px-4 py-2.5">
            {block.chat && chatTitle ? (
              <Text className="text-faint text-[13px]">
                From {chatTitle(block.chat) ?? "a chat"}
              </Text>
            ) : null}
            {block.images ? <RecordedPictures block={block} /> : null}
            {block.text ? (
              <InputText text={block.text.trim()} selectable={!inputMenu} />
            ) : null}
          </View>
          <View className="flex-row items-center gap-1 self-end">
            {harness ? <Ways at={block.at} harness={harness} /> : null}
            <Stamp time={block.time} />
            {actions}
          </View>
        </Pressable>
      );
    }
    case "command":
      // The owner's own command, as `/compact`: in the owner's bubble, as it was typed.
      return (
        <View className="max-w-[86%] self-end rounded-[20px] bg-foreground/7 px-4 py-2.5">
          <Text selectable className="font-mono text-[13.5px]">
            {block.text.trim()}
          </Text>
        </View>
      );
    case "text":
      // With a menu, a long press opens it: Copy, Listen, Fork from here; else the words are
      // selectable. Below them, when they were written, and Listen while it reads.
      return (
        <Pressable
          accessible={false}
          onLongPress={open}
          className="gap-1.5 active:opacity-70"
        >
          <MessageBody text={block.text} selectable={!inputMenu} />
          {block.time || actions || voice ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <Stamp time={block.time} />
              {actions}
              {voice ? (
                <Listen
                  place={voice.place}
                  id={block.key}
                  actorId={voice.actorId}
                  text={block.text}
                />
              ) : null}
            </View>
          ) : null}
        </Pressable>
      );
    case "thinking":
      return (
        <Fold
          // Its first line says what the reasoning is about; opened, all of it.
          summary={(open) => (
            <View className="flex-row items-center gap-2">
              <Chevron open={open} />
              <Text className="font-mono text-[12.5px] text-faint">
                {thoughtLabel(block)}
              </Text>
              <Text
                numberOfLines={1}
                className={cn(
                  "flex-1 text-[14px] text-faint italic",
                  open && "opacity-0",
                )}
              >
                {block.text.trim().split("\n")[0]}
              </Text>
            </View>
          )}
        >
          <Text
            selectable
            className="mt-1.5 ml-1.5 border-l border-border pl-3.5 text-[15px] text-muted-foreground"
          >
            {block.text}
          </Text>
        </Fold>
      );
    case "tool":
      // A subagent stands alone as a card of its own; another lone tool, in its card.
      return isSubagent(block) ? (
        <SubagentCard tool={block} chatTitle={chatTitle} />
      ) : (
        <View className="overflow-hidden rounded-xl border border-border bg-card">
          <ToolCall tool={block} chatTitle={chatTitle} />
        </View>
      );
    case "turn":
      return <Divider>{turnLabel(block)}</Divider>;
    case "error":
      return <ErrorBlock block={block} />;
    case "notice": {
      // What the harness or ZeroLux says by itself, as a background task's end: no one's
      // message. A background command that ended: the command, how it ended, what it printed.
      const ended = backgroundEnded(block.text);
      if (ended)
        return (
          <Fold
            summary={(open) => (
              <View className="flex-row items-center gap-2">
                <Chevron open={open} />
                <Text
                  numberOfLines={1}
                  className="flex-1 font-mono text-[12.5px] text-faint"
                >
                  {ended.command.split("\n")[0]}
                </Text>
                <Text
                  className={cn(
                    "text-[13px]",
                    ended.exit ? "text-destructive" : "text-faint",
                  )}
                >
                  {ended.exit === null ? "ended" : `exit ${ended.exit}`} ·{" "}
                  {spanLabel(ended.seconds * 1000)}
                </Text>
              </View>
            )}
          >
            <View className="mt-1.5 ml-1.5 border-l border-border pl-3">
              <Text
                selectable
                className="font-mono text-[12.5px] text-muted-foreground"
              >
                {`$ ${ended.command}\n${ended.output}`.trimEnd()}
              </Text>
            </View>
          </Fold>
        );
      // One with more to say opens to it.
      const [first = "", ...rest] = block.text.split("\n");
      const more = rest.join("\n").trim();
      return more ? (
        <Fold
          summary={(open) => (
            <View className="flex-row items-center gap-2">
              <Chevron open={open} />
              <Text numberOfLines={1} className="flex-1 text-[14px] text-faint">
                {first}
              </Text>
            </View>
          )}
        >
          <View className="mt-1.5 ml-1.5 border-l border-border pl-3">
            <MessageBody text={more} />
          </View>
        </Fold>
      ) : (
        <View className="flex-row items-start gap-2">
          <View className="mt-0.5">
            <InfoIcon color={faint} size={14} />
          </View>
          <Text selectable className="flex-1 text-[14px] text-faint">
            {block.text}
          </Text>
        </View>
      );
    }
    case "compacted":
      return (
        <Fold
          summary={(open) => (
            <View className="flex-row items-center gap-2">
              <Chevron open={open} />
              <Text className="text-faint text-[13px]">Context compacted</Text>
            </View>
          )}
        >
          {block.summary ? (
            <Text
              selectable
              className="mt-1.5 ml-1.5 border-l border-border pl-3.5 text-[15px] text-muted-foreground"
            >
              {block.summary}
            </Text>
          ) : null}
        </Fold>
      );
    case "agent_message":
      return <AgentMessage block={block} />;
  }
}

/**
 * A message between the harness's own agents: from whom to whom, by name where the session
 * knows them, what it is (a task, a message, an answer), and its words when they can be read.
 */
function AgentMessage({
  block,
}: {
  block: Extract<SessionBlock, { kind: "agent_message" }>;
}) {
  const named = useNamedAgent();
  const faint = String(useCSSVariable("--color-faint"));
  const who = (path: string) => named(path)?.name ?? path;
  const head = (
    <View className="flex-row items-center gap-2">
      <MessagesSquareIcon color={faint} size={14} strokeWidth={1.75} />
      <Text numberOfLines={1} className="shrink text-faint text-[13px]">
        {`${who(block.from)} → ${who(block.to)}`}
      </Text>
      {block.purpose ? (
        <Text className="text-faint text-[13.5px]">
          {agentMessagePurposes[block.purpose] ??
            block.purpose.replaceAll("_", " ")}
        </Text>
      ) : null}
    </View>
  );
  if (!block.text)
    return (
      <View className="gap-1">
        {head}
        <Text className="ml-[22px] text-[14px] text-faint">Encrypted</Text>
      </View>
    );
  return (
    <Fold
      summary={(open) => (
        <View className="gap-1">
          {head}
          {open ? null : (
            <Text
              numberOfLines={2}
              className="ml-[22px] text-[14px] text-muted-foreground"
            >
              {plainLine(block.text ?? "")}
            </Text>
          )}
        </View>
      )}
    >
      <View className="mt-1.5 ml-1.5 border-l border-border pl-3.5">
        <MessageBody text={block.text} />
      </View>
    </Fold>
  );
}

/** The last lines of a text, as a terminal shows them. */
const tail = (text: string, lines = 12) =>
  text.replace(/\n$/, "").split("\n").slice(-lines).join("\n");

const NONE: ReadonlySet<string> = new Set();
/** A tool that runs and is not recorded yet, as the line of work it will be in. */
const liveWork = (item: LiveItem): WorkRow<Item> => {
  const tools = [liveToolBlock(item)];
  const key = `live:${item.id}`;
  return {
    kind: "work",
    key,
    steps: [{ kind: "tools", key, tools }],
    tools,
    active: true,
  };
};

/**
 * What the session is producing right now, at the end of its work, drawn as its block will
 * be once the record has it: the agent's words as they come, its reasoning, a tool running
 * that the record does not show yet, named, with what it prints.
 */
export function LiveItemView({ item }: { item: LiveItem }) {
  const density = useDensity();
  switch (item.kind) {
    case "text":
      return <MessageBody text={item.text} />;
    case "thinking":
      if (density === "compact") return null;
      return (
        <Fold
          summary={(open) => (
            <View className="flex-row items-center gap-2">
              <Chevron open={open} />
              <Verb running={!item.done}>Thinking</Verb>
              <Text
                numberOfLines={1}
                className={cn(
                  "flex-1 text-[14px] text-faint italic",
                  open && "opacity-0",
                )}
              >
                {tail(item.text.trim(), 1)}
              </Text>
            </View>
          )}
        >
          <Text
            selectable
            className="mt-1.5 ml-1.5 border-l border-border pl-3.5 text-[15px] text-muted-foreground"
          >
            {item.text}
          </Text>
        </Fold>
      );
    case "output":
      if (density === "compact")
        return <Work work={liveWork(item)} live={[item]} fresh={NONE} />;
      return (
        <View className="overflow-hidden rounded-xl border border-border bg-card">
          <ToolCall tool={liveToolBlock(item)} live={item} />
        </View>
      );
  }
}

/**
 * An error of the session: its sentence, and all the harness said a tap away, to read or copy.
 * Closed until asked, whatever the density: a stack is no one's reading.
 */
function ErrorBlock({
  block,
}: {
  block: Extract<SessionBlock, { kind: "error" }>;
}) {
  const destructive = String(useCSSVariable("--color-destructive"));
  const [open, setOpen] = useState(false);
  const { summary, details } = errorShown(block);
  return (
    <View className="gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2">
      <View className="flex-row items-start gap-2">
        <View className="mt-0.5">
          <CircleAlertIcon color={destructive} size={14} />
        </View>
        <Text selectable className="flex-1 text-[15px] text-destructive">
          {summary}
        </Text>
      </View>
      {details ? (
        <View className="flex-row items-center justify-between">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              setOpen(!open);
            }}
            className="flex-row items-center gap-1 active:opacity-70"
          >
            <Chevron open={open} />
            <Text className="text-[13.5px] text-muted-foreground">Details</Text>
          </Pressable>
          {open ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => {
                void Clipboard.setStringAsync(details);
                void Haptics.selectionAsync();
              }}
              className="active:opacity-70"
            >
              <Text className="text-[13.5px] font-medium text-muted-foreground">
                Copy
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {details && open ? (
        <Text selectable className="text-muted-foreground text-[13px]">
          {details}
        </Text>
      ) : null}
    </View>
  );
}

function Chevron({ open }: { open: boolean }) {
  const faint = String(useCSSVariable("--color-faint"));
  return (
    <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
      <ChevronRightIcon
        style={open ? undefined : mirror}
        color={faint}
        size={12}
        strokeWidth={2}
      />
    </View>
  );
}

/** A centered note between two rules: where a turn ends. */
function Divider({ children }: { children: ReactNode }) {
  return (
    <View className="my-1 flex-row items-center gap-3">
      <View className="h-px flex-1 bg-border" />
      <Text className="text-faint text-[13px]">{children}</Text>
      <View className="h-px flex-1 bg-border" />
    </View>
  );
}
