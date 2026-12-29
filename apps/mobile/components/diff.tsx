import { dismissKeyboard } from "@/src/direction";
import { Fragment, useContext, useMemo } from "react";
import type { ReactElement } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseGitDiff } from "@zerolux/chat";
import type { GitDiff, GitDiffLine } from "@zerolux/chat";
import type { DiffPart, DiffProps } from "@zerolux/ui";
import { diffParts } from "@zerolux/ui/host";
import { Menu } from "@/components/action-menu";
import { Grows, useFill } from "@/components/grows";
import { LineComment, useLinePick } from "@/components/line-comment";
import { ChatList } from "@/components/ui/native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** A line's number in the file as it is now; a removed line has only the one it had. */
const lineNumber = (line: GitDiffLine) => line.new ?? line.old;

interface DiffLines {
  diff: GitDiff;
  path: string;
  note?: (text: string) => Promise<unknown>;
  /** Each line's part, when it starts one, and what can be done with it. */
  cut: (DiffPart | undefined)[];
  parts?: DiffProps["parts"];
  header: ReactElement;
  /** What shows in place of lines: why there are none. */
  empty: ReactElement;
}

/**
 * A file's changes, line by line as git shows them, in a list that takes the height left of
 * its place and scrolls by itself. With `note`, a tap on a line, then on another, picks the
 * lines between to write a note on, in a box above the keyboard: `note` takes the words to
 * send.
 */
function DiffList({ diff, path, note, cut, parts, header, empty }: DiffLines) {
  const insets = useSafeAreaInsets();
  const { lines } = diff;
  const pick = useLinePick();
  useFill(true);
  // The rows are drawn again when the lines picked change, or what a part offers.
  const drawn = useMemo(() => [pick.picked, parts], [pick.picked, parts]);
  return (
    // From edge to edge, through the margin its place keeps at the sides.
    <View className="-mx-5 flex-1">
      <ChatList
        data={lines}
        extraData={drawn}
        keyExtractor={(_, index) => String(index)}
        renderItem={({ item, index }) => (
          <DiffRow
            line={item as GitDiffLine}
            picked={pick.has(index)}
            pick={note ? () => pick.pick(index) : undefined}
            part={cut[index]}
            parts={parts}
          />
        )}
        contentContainerClassName="py-2"
        keyboardDismissMode={dismissKeyboard}
        keyboardOffset={insets.bottom}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
      />
      {pick.picked && note ? (
        <LineComment
          send={note}
          path={path}
          from={lineNumber(lines[pick.picked.from]!) ?? 0}
          to={lineNumber(lines[pick.picked.to]!) ?? 0}
          done={pick.clear}
        />
      ) : null}
    </View>
  );
}

/** The same lines in the flow of a page that scrolls: all drawn, the note's box under them. */
function DiffFlow({ diff, path, note, cut, parts, header, empty }: DiffLines) {
  const { lines } = diff;
  const pick = useLinePick();
  if (!lines.length) return empty;
  return (
    <View>
      {header}
      {lines.map((line, index) => (
        <Fragment key={index}>
          <DiffRow
            line={line}
            picked={pick.has(index)}
            pick={note ? () => pick.pick(index) : undefined}
            part={cut[index]}
            parts={parts}
          />
          {note && pick.picked?.to === index ? (
            <LineComment
              inline
              send={note}
              path={path}
              from={lineNumber(lines[pick.picked.from]!) ?? 0}
              to={lineNumber(line) ?? 0}
              done={pick.clear}
            />
          ) : null}
        </Fragment>
      ))}
    </View>
  );
}

/** `@zerolux/ui`'s Diff: a file's unified diff as its lines, with what was added and removed. */
export function Diff({ patch, path, onNote, parts }: DiffProps) {
  const diff = useMemo(() => parseGitDiff(patch), [patch]);
  const cut = useMemo(() => diffParts(diff.lines), [diff]);
  // Where there is a height to take, the list takes it; elsewhere it is as tall as its lines.
  const Lines = useContext(Grows) ? DiffList : DiffFlow;
  return (
    <Lines
      diff={diff}
      path={path}
      note={onNote}
      cut={cut}
      parts={parts}
      header={
        <Text className="px-4 pb-1.5 font-mono text-xs text-muted-foreground">
          +{diff.added} -{diff.removed}
        </Text>
      }
      empty={
        <Text className="px-4 py-2 text-sm text-faint">
          {diff.binary ? "Binary file" : "No changes here now."}
        </Text>
      }
    />
  );
}

/** One line of the diff: a hunk's header, or a line with its number, kept, added or removed. */
function DiffRow({
  line,
  picked,
  pick,
  part,
  parts,
}: {
  line: GitDiffLine;
  picked: boolean;
  /** Picks the line to write a note on; none for who only reads. */
  pick?: () => void;
  /** The part a `@@` line starts. */
  part?: DiffPart;
  parts?: DiffProps["parts"];
}) {
  if (line.kind === "hunk") {
    const [first, ...rest] = part && parts ? parts(part) : [];
    return (
      <View className="mt-1 min-h-9 flex-row items-center gap-1 bg-muted pl-3">
        <Text
          numberOfLines={1}
          className="flex-1 py-1 font-mono text-[11px] text-muted-foreground"
        >
          {line.text}
        </Text>
        {first ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: first.disabled }}
            disabled={first.disabled}
            onPress={first.onPress}
            hitSlop={6}
            className="px-2 py-1.5 active:opacity-60"
          >
            <Text
              className={cn(
                "text-[13px] font-medium",
                first.tone === "danger" && "text-destructive",
              )}
            >
              {first.title}
            </Text>
          </Pressable>
        ) : null}
        {rest.length ? (
          <Menu label={`${line.text} actions`} items={rest} />
        ) : null}
      </View>
    );
  }
  return (
    <Pressable
      disabled={!pick}
      onPress={pick}
      accessibilityRole="button"
      accessibilityState={{ selected: picked, disabled: !pick }}
      className={cn(
        "flex-row",
        line.kind === "added" && "bg-success/10",
        line.kind === "removed" && "bg-destructive/10",
        picked && "bg-human/25",
      )}
    >
      <Text
        className={cn(
          "min-w-10 pe-1.5 text-right font-mono text-[11px] leading-[18px] text-faint",
          line.kind === "removed" && "opacity-60",
        )}
      >
        {lineNumber(line) ?? ""}
      </Text>
      <Text
        className={cn(
          "min-w-4 text-center font-mono text-xs leading-[18px]",
          line.kind === "added" && "text-success",
          line.kind === "removed" && "text-destructive",
        )}
      >
        {line.kind === "added" ? "+" : line.kind === "removed" ? "-" : ""}
      </Text>
      <Text
        className={cn(
          "flex-1 pr-2 font-mono text-xs leading-[18px]",
          line.kind === "same" ? "text-faint" : "text-foreground/90",
        )}
      >
        {line.text || " "}
      </Text>
    </Pressable>
  );
}
