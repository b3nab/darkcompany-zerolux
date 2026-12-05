import {
  createContext,
  Fragment,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { Pressable, View } from "react-native";
import type { HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { parseGitDiff } from "@zerolux/chat";
import type { GitDiff, GitDiffLine } from "@zerolux/chat";
import type { DiffProps } from "@zerolux/ui";
import { LineComment, useLinePick } from "@/components/line-comment";
import { ChatList } from "@/components/ui/native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** A line's number in the file as it is now; a removed line has only the one it had. */
const lineNumber = (line: GitDiffLine) => line.new ?? line.old;

/** A place that gives what is in it its height: where it is, and how tall. */
const Room = createContext<
  { place: RefObject<HostInstance | null>; height?: number } | undefined
>(undefined);

/**
 * A place that gives what is in it its height, as a sheet that fills does: a Diff there takes
 * what is left of it below itself, whatever holds it, and scrolls by itself; elsewhere it is
 * as tall as its lines, in the page that scrolls.
 */
export function Fills({
  value,
  children,
}: {
  value: boolean;
  children: ReactNode;
}) {
  const place = useRef<HostInstance>(null);
  const [height, setHeight] = useState<number>();
  const room = useMemo(() => ({ place, height }), [height]);
  if (!value) return children;
  return (
    <Room value={room}>
      <View
        ref={place}
        collapsable={false}
        className="flex-1"
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
      >
        {children}
      </View>
    </Room>
  );
}

interface DiffLines {
  diff: GitDiff;
  path: string;
  note?: (text: string) => Promise<unknown>;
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
function DiffList({ diff, path, note, header, empty }: DiffLines) {
  const insets = useSafeAreaInsets();
  const { lines } = diff;
  const pick = useLinePick();
  const room = useContext(Room)!;
  const self = useRef<HostInstance>(null);
  const [top, setTop] = useState(0);
  // Where it starts in its place: what holds it there may not pass the height on.
  const measure = () => {
    const place = room.place.current;
    if (place) self.current?.measureLayout(place, (_x, y) => setTop(y));
  };
  useLayoutEffect(measure);
  return (
    <View
      ref={self}
      collapsable={false}
      onLayout={measure}
      style={{ height: Math.max(0, (room.height ?? 0) - top) }}
    >
      <ChatList
        data={lines}
        // The rows are drawn again when the lines picked change.
        extraData={pick.picked}
        keyExtractor={(_, index) => String(index)}
        renderItem={({ item, index }) => (
          <DiffRow
            line={item as GitDiffLine}
            picked={pick.has(index)}
            pick={note ? () => pick.pick(index) : undefined}
          />
        )}
        contentContainerClassName="py-2"
        keyboardDismissMode="interactive"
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
function DiffFlow({ diff, path, note, header, empty }: DiffLines) {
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
export function Diff({ patch, path, onNote }: DiffProps) {
  const diff = useMemo(() => parseGitDiff(patch), [patch]);
  const Lines = useContext(Room) ? DiffList : DiffFlow;
  return (
    <Lines
      diff={diff}
      path={path}
      note={onNote}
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
}: {
  line: GitDiffLine;
  picked: boolean;
  /** Picks the line to write a note on; none for who only reads. */
  pick?: () => void;
}) {
  if (line.kind === "hunk")
    return (
      <Text
        numberOfLines={1}
        className="mt-1 bg-muted px-3 py-1 font-mono text-[11px] text-muted-foreground"
      >
        {line.text}
      </Text>
    );
  return (
    <Pressable
      disabled={!pick}
      onPress={pick}
      accessibilityRole="button"
      accessibilityState={{ selected: picked }}
      className={cn(
        "flex-row",
        line.kind === "added" && "bg-success/10",
        line.kind === "removed" && "bg-destructive/10",
        picked && "bg-human/25",
      )}
    >
      <Text
        className={cn(
          "w-10 pr-1.5 text-right font-mono text-[11px] leading-[18px] text-faint",
          line.kind === "removed" && "opacity-60",
        )}
      >
        {lineNumber(line) ?? ""}
      </Text>
      <Text
        className={cn(
          "w-4 text-center font-mono text-xs leading-[18px]",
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
