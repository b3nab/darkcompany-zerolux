import { useRef, useState } from "react";
import { PixelRatio, View } from "react-native";
import Svg, { Circle, Rect, Text as SvgText } from "react-native-svg";
import { useCSSVariable } from "uniwind";
import { authorColor } from "@zerolux/chat";
import { authorGround } from "@/components/author";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { keptKey, useKernel } from "../src/kernel";
import type { ElsewhereState as State } from "../src/kernel";

const sizes = {
  sm: "size-7 rounded-[7px]",
  md: "size-9 rounded-[9px]",
  lg: "size-16 rounded-2xl",
};
const letters = { sm: "text-[13px]", md: "text-base", lg: "text-[28px]" };

/** A workspace's mark: its initial, in a color of its own. The name is said beside it. */
export function WorkspaceMark({
  id,
  name,
  size = "md",
}: {
  id: string;
  name: string;
  size?: keyof typeof sizes;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={cn("items-center justify-center overflow-hidden", sizes[size])}
    >
      <View className={cn("absolute inset-0 opacity-16", authorGround(name))} />
      <Text
        adjustsFontSizeToFit
        numberOfLines={1}
        className={cn("font-semibold", authorColor(name), letters[size])}
      >
        {(name.trim()[0] ?? "·").toUpperCase()}
      </Text>
    </View>
  );
}

/** The chats with unread messages in the workspaces that are not open. */
export function useUnreadElsewhere() {
  const { elsewhere, workspaces, current } = useKernel();
  const open = current && keptKey(current);
  return workspaces.reduce((sum, w) => {
    const state = keptKey(w) === open ? undefined : elsewhere[keptKey(w)];
    return sum + (state?.state === "ready" ? state.unread : 0);
  }, 0);
}

/** The picture's side, and the mark's in it: around it is room for the count. */
const PICTURE = 44;
const MARK = 28;

/**
 * The open workspace's mark as a picture, as the system's bar takes its icons, with how many
 * chats are unread in the others: the bar would cut a count of its own at the button's edge.
 * With it comes what draws it, to put in the page; no picture until it is drawn.
 */
export function useMarkPicture(name: string, unread: number) {
  const [color, attention, ground] = useCSSVariable([
    authorColor(name).replace("text-", "--color-"),
    "--color-attention",
    "--color-background",
  ]).map(String);
  const svg = useRef<Svg>(null);
  const [drawn, setDrawn] = useState<{ of: string; uri: string }>();
  const count = unread > 9 ? "9+" : String(unread);
  const letter = (name.trim()[0] ?? "·").toUpperCase();
  const of = [letter, color, unread ? count : "", attention].join();
  const take = () =>
    svg.current?.toDataURL(
      (data) => setDrawn({ of, uri: `data:image/png;base64,${data}` }),
      { width: PICTURE, height: PICTURE },
    );
  const text = {
    textAnchor: "middle",
    fontFamily: "Overpass",
    fontWeight: "600",
  } as const;
  const edge = (PICTURE - MARK) / 2;
  return {
    // The one before stays until the next is drawn.
    picture: drawn && {
      uri: drawn.uri,
      width: PICTURE,
      height: PICTURE,
      scale: PixelRatio.get(),
    },
    drawing: (
      <View
        key={of}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onLayout={() => requestAnimationFrame(take)}
        style={{ position: "absolute", left: -2 * PICTURE, top: 0 }}
      >
        <Svg ref={svg} width={PICTURE} height={PICTURE}>
          <Rect
            x={edge}
            y={edge}
            width={MARK}
            height={MARK}
            rx={8}
            fill={color}
            fillOpacity={0.18}
          />
          <SvgText
            {...text}
            x={PICTURE / 2}
            y={27.4}
            fontSize={15.5}
            fill={color}
          >
            {letter}
          </SvgText>
          {unread ? (
            <>
              <Circle cx={35} cy={9.5} r={8.5} fill={attention} />
              <SvgText {...text} x={35} y={13.4} fontSize={11} fill={ground}>
                {count}
              </SvgText>
            </>
          ) : null}
        </Svg>
      </View>
    ),
  };
}

/** What a workspace that is not open says under its name: its unread chats, or why it cannot be read. */
export function elsewhereLine(state?: State) {
  if (!state) return "";
  if (state.state === "signed-out") return "Signed out";
  if (state.state === "offline") return "Offline";
  return state.unread
    ? `${state.unread} unread ${state.unread === 1 ? "chat" : "chats"}`
    : "";
}

/** A count of unread chats, in the app's attention color. */
export function Unread({ count }: { count: number }) {
  return (
    <View className="h-[22px] min-w-[22px] items-center justify-center rounded-full bg-attention px-1.5">
      <Text className="text-[12px] font-bold text-background">
        {count > 99 ? "99+" : count}
      </Text>
    </View>
  );
}
