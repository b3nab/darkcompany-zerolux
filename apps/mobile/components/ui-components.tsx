import * as Haptics from "expo-haptics";
import { usePreventRemove } from "expo-router";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MinusIcon,
  XIcon,
} from "lucide-react-native";
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import type { TextInputInstance } from "react-native";
import {
  ActivityIndicator,
  Animated,
  Easing,
  I18nManager,
  Image as NativeImage,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch as NativeSwitch,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Reanimated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import type {
  BadgeTone,
  ButtonProps,
  FileButtonProps,
  MenuEntry,
  MenuItem,
  MenuProps,
  PageProps,
  Tone,
  UiComponents,
} from "@zerolux/ui";
import { PageSheet } from "@/components/page-sheet";
import { ScreenTitle } from "@/components/screen";
import { Menu, RowMenu, useActionSheet } from "@/components/action-menu";
import { MiniMonth, MonthGrid, TimeGrid } from "@/components/calendar";
import { DateInput } from "@/components/date-input";
import { Diff } from "@/components/diff";
import { Grows, nothing, useFill, useHolder } from "@/components/grows";
import { Html } from "@/components/email-html";
import { FolderInput } from "@/components/folder-input";
import { ActorMark } from "@/components/member";
import { MessageBody } from "@/components/message-body";
import { palette, PersonMark } from "@/components/person-mark";
import { Segmented } from "@/components/segmented";
import { SettingSelect } from "@/components/setting-select";
import { Toaster } from "@/components/toast";
import { TokenInput } from "@/components/token-input";
import { Button as AppButton } from "@/components/ui/button";
import { Input as AppInput } from "@/components/ui/input";
import { Text as AppText } from "@/components/ui/text";
import { Icon, IconButton, lucideIcon } from "@/components/ui-icon";
import { fileSources } from "@/components/pick-files";
import { SearchField } from "@/components/search-field";
import { SwipeRow } from "@/components/swipe-row";
import { Choosing, Table } from "@/components/ui-table";
import { useReveal, useStuck, ViewScroll } from "@/components/view-scroll";
import { cn } from "@/lib/utils";
import { useBack } from "@/src/back";
import { mirror } from "@/src/direction";
import { useSession } from "../src/kernel";

const textTone: Record<Tone, string> = {
  default: "text-foreground",
  muted: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
  agent: "text-agent-foreground",
  human: "text-human-foreground",
  attention: "text-attention",
};
const badgeTone: Record<BadgeTone, string> = {
  default: "bg-muted",
  muted: "bg-muted",
  success: "bg-success/15",
  warning: "bg-warning/15",
  danger: "bg-destructive/15",
  agent: "bg-agent/15",
  human: "bg-human/15",
  attention: "bg-attention/15",
  accent: "bg-accent",
};
const dotTone: Record<BadgeTone, string> = {
  default: "bg-faint",
  muted: "bg-faint",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  agent: "bg-agent",
  human: "bg-human",
  attention: "bg-attention",
  accent: "bg-foreground/60",
};

/** Columns as wide as most of the screen, so the next one shows at its edge. */
const COLUMN = 0.8;

/**
 * As wide as what it holds, in a column or a row alike: a row of its own keeps it from
 * stretching across a column, and leaves a row's alignment to the row.
 */
function Fit({ children }: { children: ReactNode }) {
  return <View className="max-w-full flex-row">{children}</View>;
}

/** A button's ink, for the icon before its title. */
const buttonInk = {
  primary: "--color-primary-foreground",
  danger: "--color-destructive-foreground",
  secondary: "--color-foreground",
  ghost: "--color-foreground",
} as const;

const Button: UiComponents["Button"] = function Button({
  title,
  onPress,
  icon,
  variant = "primary",
  disabled,
  busy,
  menu,
}) {
  const ink = String(useCSSVariable(buttonInk[variant]));
  const Drawn = icon ? lucideIcon(icon) : undefined;
  return (
    <Fit>
      <AppButton
        variant={
          variant === "danger"
            ? "destructive"
            : variant === "secondary"
              ? "outline"
              : variant === "ghost"
                ? "ghost"
                : "default"
        }
        accessibilityLabel={title}
        accessibilityState={{ busy }}
        disabled={disabled || busy}
        onPress={onPress}
      >
        {busy ? (
          <ActivityIndicator size="small" />
        ) : Drawn ? (
          <Drawn color={ink} size={16} strokeWidth={1.75} />
        ) : null}
        <AppText>{title}</AppText>
      </AppButton>
      {/* Its other ways, a menu beside it. */}
      {menu?.length ? (
        <Menu
          label={`More ways to ${title}`}
          icon="chevron-down"
          items={menu}
        />
      ) : null}
    </Fit>
  );
};

/** A box to tick: filled with a tick, or with a dash when only part of it is. */
const Check: UiComponents["Check"] = function Check({
  value,
  onChange,
  label,
  disabled,
}) {
  const [primary, ink] = useCSSVariable([
    "--color-primary",
    "--color-primary-foreground",
  ]).map(String);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{
        checked: value === "mixed" ? "mixed" : value,
        disabled,
      }}
      // Disabled, it still takes its touch: the row around it does not open in its place.
      onPress={() => {
        if (disabled) return;
        void Haptics.selectionAsync();
        onChange(value !== true);
      }}
      hitSlop={10}
      className={cn(
        "size-5 items-center justify-center rounded-lg border-[1.5px]",
        value === true
          ? "border-primary bg-primary"
          : value === "mixed"
            ? "border-primary"
            : "border-input",
        disabled && "opacity-40",
      )}
    >
      {value === true ? (
        <CheckIcon color={ink} size={14} strokeWidth={3} />
      ) : value === "mixed" ? (
        <MinusIcon color={primary} size={14} strokeWidth={3} />
      ) : null}
    </Pressable>
  );
};

const Tabs: UiComponents["Tabs"] = ({ items, value, onChange }) => (
  <Segmented
    options={items.map((item) => [item.value, item.label, item.count])}
    value={value}
    choose={onChange}
  />
);

/** Its content down to the sheet's foot, above the keyboard while it is up. */
function Lifted({ children }: { children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  const { height: keyboard } = useReanimatedKeyboardAnimation();
  const lifted = useAnimatedStyle(() => ({
    paddingBottom: Math.max(bottom, -keyboard.value) + 8,
  }));
  return (
    <Reanimated.View style={lifted} className="flex-1 gap-3 px-5">
      {children}
    </Reanimated.View>
  );
}

const Sheet: UiComponents["Sheet"] = ({
  open,
  onClose,
  title,
  fill,
  size,
  children,
}) => {
  const large = size === "large";
  return (
    <PageSheet open={open} onClose={onClose}>
      <View
        className={cn(
          "flex-row items-center justify-between gap-2 border-b border-border py-3 pl-5",
          large ? "pr-2" : "pr-5",
        )}
      >
        <AppText numberOfLines={1} className="shrink text-[17px] font-semibold">
          {title}
        </AppText>
        {large ? (
          <View className="-my-2">
            <IconButton icon="x" label="Close" onPress={onClose} />
          </View>
        ) : (
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12}>
            <AppText className="text-base font-medium">Done</AppText>
          </Pressable>
        )}
      </View>
      {large ? (
        // A window to work in: its content fills it, its foot above the keyboard.
        <Grows.Provider value={nothing}>
          <Lifted>{children}</Lifted>
        </Grows.Provider>
      ) : fill ? (
        // What takes its height scrolls by itself, down to the sheet's edge; the rest keeps
        // the page's margin at its sides, which a Diff goes through.
        <Grows.Provider value={nothing}>
          <View className="flex-1 gap-3 px-5 pt-3">{children}</View>
        </Grows.Provider>
      ) : (
        <ViewScroll className="gap-4 px-5 py-5">{children}</ViewScroll>
      )}
      <Toaster />
    </PageSheet>
  );
};

/** Groups of a menu, a line between them; empty ones go. */
const joined = (...groups: MenuEntry[][]) =>
  groups
    .filter((group) => group.length)
    .flatMap((group, i) =>
      i ? [{ divider: true } as MenuEntry, ...group] : group,
    );

const FileButton: UiComponents["FileButton"] = ({
  title,
  onFiles,
  multiple = false,
  variant = "secondary",
  busy,
  disabled,
}) => {
  const { show, sheet } = useActionSheet();
  return (
    <>
      <Button
        title={title}
        variant={variant}
        busy={busy}
        disabled={disabled}
        onPress={() => show(fileSources(multiple, onFiles))}
      />
      {sheet}
    </>
  );
};

/** Parts as they are, a fragment's own among them. */
const flat = (node: ReactNode): ReactNode[] =>
  Children.toArray(node).flatMap((part) =>
    isValidElement<{ children?: ReactNode }>(part) && part.type === Fragment
      ? flat(part.props.children)
      : [part],
  );

/**
 * A page's header sorted for a phone: its views on a line of their own; beside the title its
 * icons and its main action; the other buttons, its "…" menus and the page's own menu under
 * one "…".
 */
function headerParts(actions: ReactNode, menu: MenuEntry[] = []) {
  const tabs: ReactNode[] = [];
  const shown: ReactNode[] = [];
  const folded: MenuItem[] = [];
  const menus: MenuEntry[] = [];
  for (const part of flat(actions)) {
    if (!isValidElement(part)) shown.push(part);
    else if (part.type === Tabs) tabs.push(part);
    else if (part.type === Menu) {
      const { icon = "ellipsis", items } = part.props as MenuProps;
      if (icon === "ellipsis") menus.push(...items);
      else shown.push(part);
    } else if (part.type === Button || part.type === FileButton) {
      const props = part.props as Partial<ButtonProps & FileButtonProps>;
      const variant =
        props.variant ?? (part.type === Button ? "primary" : "secondary");
      if (variant === "primary" && !shown.some(isMain)) shown.push(part);
      else
        folded.push({
          title: props.title ?? "",
          icon: props.icon,
          onPress: props.onPress,
          onFiles: props.onFiles,
          multiple: props.multiple,
          disabled: props.disabled || props.busy,
          tone: variant === "danger" ? "danger" : undefined,
        });
    } else shown.push(part);
  }
  // What the page's menu already has is not said twice.
  const titles = new Set(menu.map((entry) => "title" in entry && entry.title));
  return {
    tabs,
    shown,
    more: joined(
      menu,
      folded.filter((item) => !titles.has(item.title)),
      menus,
    ),
  };
}

/** The page's main action, beside its title. */
const isMain = (part: ReactNode) =>
  isValidElement(part) && (part.type === Button || part.type === FileButton);

/**
 * What is open in a page, over it: a reading pane takes the whole screen, anything else comes
 * up as a sheet; its own actions in its header, beside the way out. A cover is pushed as a
 * screen of its own.
 */
function Inspector({
  back,
  ...inspector
}: NonNullable<PageProps["inspector"]> & {
  /** The page's name, on the way back to it. */
  back?: string;
}) {
  const { title, content, onClose, wide, actions, cover } = inspector;
  const { top } = useSafeAreaInsets();
  const ink = String(useCSSVariable("--color-foreground"));
  if (cover) return <Cover {...inspector} back={back} />;
  const close = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Close"
      onPress={onClose}
      hitSlop={8}
      className="size-10 items-center justify-center rounded-2xl active:bg-accent"
    >
      <XIcon color={ink} size={22} strokeWidth={1.5} />
    </Pressable>
  );
  const header = (
    <View
      className="flex-row flex-wrap items-center gap-1 border-b border-border py-1.5 pr-2 pl-2"
      style={wide ? { paddingTop: top + 6 } : undefined}
    >
      {wide ? close : null}
      <AppText
        accessibilityRole="header"
        numberOfLines={1}
        className={cn(
          "min-w-0 flex-1",
          wide
            ? "text-[15.5px] text-muted-foreground"
            : "pl-3 text-[17px] font-semibold",
        )}
      >
        {title}
      </AppText>
      {actions ? (
        <View className="max-w-full flex-row flex-wrap items-center">
          {actions}
        </View>
      ) : null}
      {wide ? null : close}
    </View>
  );
  const body = (
    <View className="flex-1 bg-background">
      {header}
      <ViewScroll className="gap-4 px-5 pt-4 pb-12">{content}</ViewScroll>
      <Toaster />
    </View>
  );
  return wide ? (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      {body}
    </Modal>
  ) : (
    <PageSheet open onClose={onClose}>
      {body}
    </PageSheet>
  );
}

/** The strip along the screen's leading edge a swipe back starts from, over what is read. */
const EDGE = 20;
const direction = I18nManager.isRTL ? -1 : 1;

/**
 * The open thing as a screen pushed over the page, as a message read in Apple Mail: the way
 * back to the page at the top, its title, the content, its actions along a bar at the foot.
 * A swipe from the leading edge goes back; the page under it keeps where it was scrolled.
 */
function Cover({
  title,
  content,
  onClose,
  actions,
  back,
}: NonNullable<PageProps["inspector"]> & { back?: string }) {
  const { top, bottom } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const ink = String(useCSSVariable("--color-foreground"));
  const x = useRef(new Animated.Value(width)).current;
  const leaving = useRef(false);
  useEffect(() => {
    Animated.timing(x, {
      toValue: 0,
      duration: 320,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [x]);
  const close = useRef(onClose);
  close.current = onClose;
  const leave = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    Animated.timing(x, {
      toValue: width,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => close.current());
  }, [x, width]);
  const edge = useMemo(
    () =>
      PanResponder.create({
        // The strip is the page's margin: nothing in it to press.
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_, { dx }) =>
          x.setValue(Math.max(0, dx * direction)),
        onPanResponderRelease: (_, { dx, vx }) => {
          if (dx * direction > width / 3 || vx * direction > 0.5)
            return leave();
          Animated.spring(x, {
            toValue: 0,
            bounciness: 0,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderTerminate: () =>
          Animated.spring(x, { toValue: 0, useNativeDriver: true }).start(),
      }),
    [x, width, leave],
  );
  const parts = flat(actions);
  return (
    <Modal visible transparent animationType="none" onRequestClose={leave}>
      {/* The page dims under it as it comes. */}
      <Animated.View
        pointerEvents="none"
        className="absolute inset-0 bg-background"
        style={{
          opacity: x.interpolate({
            inputRange: [0, width],
            outputRange: [0.6, 0],
            extrapolate: "clamp",
          }),
        }}
      />
      <Animated.View
        className="flex-1 border-s border-border bg-background"
        style={{ transform: [{ translateX: Animated.multiply(x, direction) }] }}
      >
        <View
          className="flex-row items-center gap-2 pr-3 pl-1"
          style={{ paddingTop: top, minHeight: top + 44 }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={back ? `Back to ${back}` : "Back"}
            onPress={leave}
            hitSlop={8}
            className="max-w-[45%] flex-row items-center gap-0.5 py-2 pr-2 active:opacity-60"
          >
            <ChevronLeftIcon
              style={mirror}
              color={ink}
              size={26}
              strokeWidth={1.75}
            />
            {back && fontScale <= 1.3 ? (
              <AppText numberOfLines={1} className="shrink text-[17px]">
                {back}
              </AppText>
            ) : null}
          </Pressable>
          <AppText
            accessibilityRole="header"
            numberOfLines={1}
            className={cn(
              "min-w-0 flex-1 text-[14.5px] text-muted-foreground",
              I18nManager.isRTL ? "text-left" : "text-right",
            )}
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {title}
          </AppText>
        </View>
        <ViewScroll className="gap-4 px-5 pt-2 pb-12">{content}</ViewScroll>
        {parts.length ? (
          <View
            className="flex-row flex-wrap items-center justify-between border-t border-border px-3 pt-1"
            style={{ paddingBottom: Math.max(bottom, 8) }}
          >
            {parts}
          </View>
        ) : null}
        {/* Over the content, since a message's own view keeps its touches. */}
        <View
          {...edge.panHandlers}
          className="absolute top-0 bottom-0 start-0"
          style={{ width: EDGE }}
        />
        <Toaster />
      </Animated.View>
    </Modal>
  );
}

/**
 * Rows under their group's name, which holds on to the top while its rows scroll by; in a
 * frame of their own, or straight on the page.
 */
const List: UiComponents["List"] = function List({ title, plain, children }) {
  const stuck = useStuck();
  const rows = Children.toArray(children);
  return (
    <View ref={stuck.part} collapsable={false} onLayout={stuck.onLayout}>
      {title ? (
        <Animated.View
          onLayout={stuck.onHeader}
          style={{ transform: [{ translateY: stuck.offset }] }}
          className="z-10 bg-background pt-1 pb-2"
        >
          <AppText
            accessibilityRole="header"
            className="shrink text-faint text-[13.5px]"
          >
            {title}
          </AppText>
        </Animated.View>
      ) : null}
      <View
        className={cn(
          plain
            ? "-mx-2 gap-0.5"
            : "overflow-hidden rounded-xl border border-border bg-card",
        )}
      >
        {rows.map((row, i) => (
          <View
            key={i}
            className={cn(i > 0 && !plain && "border-t border-border")}
          >
            {row}
          </View>
        ))}
      </View>
    </View>
  );
};

/** An icon alone among a row's chips: a mark, as a paperclip or a star. */
const isMark = (part: ReactNode) => isValidElement(part) && part.type === Icon;

/** A row still coming: its shape on a phone, breathing, without words. */
function ItemShape() {
  const glow = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, {
          toValue: 1,
          duration: 700,
          useNativeDriver: true,
        }),
        Animated.timing(glow, {
          toValue: 0.5,
          duration: 700,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [glow]);
  const bar = "h-3 rounded-lg bg-muted";
  return (
    <Animated.View
      accessibilityLabel="Loading"
      style={{ opacity: glow }}
      className="gap-3 py-3.5 pr-3 pl-5"
    >
      <View className="flex-row justify-between">
        <View className={cn(bar, "w-32")} />
        <View className={cn(bar, "w-10")} />
      </View>
      <View className={cn(bar, "w-3/4")} />
      <View className={cn(bar, "w-11/12")} />
    </Animated.View>
  );
}

/**
 * A rich row, as Apple Mail's: who in bold with when at the right, the line that stands out,
 * the quiet one, its chips. Unread rows carry a dot in the gutter; a long press holds its
 * menu, a swipe its actions.
 */
const Item: UiComponents["Item"] = function Item({
  title,
  count,
  subtitle,
  meta,
  headline,
  description,
  leading,
  footer,
  unread,
  selected,
  onPress,
  menu,
  layout,
  actions,
  loading,
}) {
  if (loading) return <ItemShape />;
  // Its marks, as a paperclip, go beside when it came; its chips under its words.
  const parts = flat(footer);
  const marks = parts.filter(isMark);
  const chips = parts.filter((part) => !isMark(part));
  const body = (
    <>
      {unread ? (
        <View className="absolute top-[15px] start-1.5 size-2.5 rounded-full bg-primary" />
      ) : null}
      {leading ? <View className="pt-0.5">{leading}</View> : null}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row flex-wrap items-baseline gap-2">
          <View className="min-w-16 flex-1 flex-row flex-wrap items-baseline gap-1.5">
            <AppText
              numberOfLines={1}
              className="shrink text-[16px] leading-[20px] font-semibold"
            >
              {title}
            </AppText>
            {count && count > 1 ? (
              <AppText
                style={{ fontVariant: ["tabular-nums"] }}
                className="text-[14.5px] text-muted-foreground"
              >
                {count}
              </AppText>
            ) : null}
            {subtitle ? (
              <AppText
                numberOfLines={1}
                className="shrink-[2] text-[14.5px] text-faint"
              >
                {`· ${subtitle}`}
              </AppText>
            ) : null}
          </View>
          {marks.length ? (
            <View className="flex-row items-center gap-1 self-center">
              {marks}
            </View>
          ) : null}
          {meta ? (
            <AppText
              numberOfLines={1}
              style={{ fontVariant: ["tabular-nums"] }}
              className={cn(
                "text-[15px]",
                unread ? "text-foreground/80" : "text-muted-foreground",
              )}
            >
              {meta}
            </AppText>
          ) : null}
        </View>
        {headline ? (
          <AppText
            numberOfLines={1}
            className={cn(
              "text-[15.5px] leading-[19px]",
              unread ? "font-medium text-foreground" : "text-foreground/90",
            )}
          >
            {headline}
          </AppText>
        ) : null}
        {description ? (
          <AppText
            numberOfLines={layout === "line" ? 1 : 2}
            className="text-[14.5px] leading-[18px] text-muted-foreground"
          >
            {description}
          </AppText>
        ) : null}
        {chips.length ? (
          <View className="mt-1.5 flex-row flex-wrap items-center gap-1.5">
            {chips}
          </View>
        ) : null}
      </View>
      {/* A hairline under the row, from where its words start. */}
      {selected ? null : (
        <View
          className="absolute end-0 bottom-0 start-5 bg-border"
          style={{ height: StyleSheet.hairlineWidth }}
        />
      )}
    </>
  );
  const row = cn(
    "relative flex-row gap-3 py-2 pr-3 pl-5",
    selected ? "bg-accent" : "bg-background",
  );
  const pressable = (
    <RowMenu items={menu} actions={actions}>
      {onPress || menu?.length || actions?.length ? (
        <Pressable
          accessible={!!onPress}
          accessibilityRole="button"
          accessibilityLabel={[title, headline].filter(Boolean).join(": ")}
          accessibilityState={{ selected }}
          accessibilityActions={actions?.map((action) => ({
            name: action.label,
            label: action.label,
          }))}
          onAccessibilityAction={({ nativeEvent }) =>
            actions
              ?.find((action) => action.label === nativeEvent.actionName)
              ?.onPress()
          }
          onPress={
            onPress &&
            (() => {
              void Haptics.selectionAsync();
              onPress();
            })
          }
          className={cn(row, onPress && "active:bg-accent")}
        >
          {body}
        </Pressable>
      ) : (
        <View className={row}>{body}</View>
      )}
    </RowMenu>
  );
  return (
    <View className="overflow-hidden rounded-xl">
      {actions?.length ? (
        <SwipeRow actions={actions}>{pressable}</SwipeRow>
      ) : (
        pressable
      )}
    </View>
  );
};

const RowTitle = createContext("Switch");

/** Lines of a field's words, in points. */
const LINE = 22;

/**
 * A field: boxed, its label over it; plain, as a message's fields, its label before the value
 * and a hairline under it, or only the words when it holds many lines, growing as they come.
 */
const Input: UiComponents["Input"] = function Input({
  value,
  onChange,
  label,
  placeholder,
  multiline,
  secure,
  disabled,
  autoFocus,
  onSubmit,
  plain,
  lines,
  fill,
}) {
  const large = useWindowDimensions().fontScale > 1.3;
  const fills = Boolean(multiline && fill);
  useFill(fills);
  const box = useRef<TextInputInstance>(null);
  const reveal = useReveal(box);
  const tall = multiline
    ? { minHeight: (lines ?? (plain ? 1 : 3)) * LINE + 16 }
    : undefined;
  const field = {
    ref: box,
    onFocus: reveal,
    value,
    onChangeText: onChange,
    placeholder,
    accessibilityLabel:
      label ||
      placeholder ||
      (secure ? "Password" : multiline ? "Text" : "Value"),
    accessibilityState: { disabled },
    multiline,
    secureTextEntry: secure,
    editable: !disabled,
    autoFocus,
    onSubmitEditing: onSubmit,
  };
  if (plain && multiline)
    return (
      <TextInput
        {...field}
        textAlignVertical="top"
        scrollEnabled={fills}
        style={tall}
        className={cn(
          "py-2 font-sans text-[16px] leading-[22px] text-foreground placeholder:text-faint",
          fills && "flex-1",
          disabled && "opacity-50",
        )}
      />
    );
  if (plain)
    return (
      <View
        className={cn(
          "min-h-11 gap-2 border-border",
          !large && "flex-row items-center",
          disabled && "opacity-50",
        )}
        style={{ borderBottomWidth: StyleSheet.hairlineWidth }}
      >
        {label ? (
          <AppText className="shrink text-[15.5px] text-faint">{label}</AppText>
        ) : null}
        <TextInput
          {...field}
          returnKeyType={onSubmit ? "done" : "next"}
          className={cn(
            "min-h-11 min-w-0 font-sans text-[16px] text-foreground placeholder:text-faint",
            !large && "flex-1",
          )}
        />
      </View>
    );
  return (
    <View className={cn("flex-1 gap-1.5", fills && "min-h-0")}>
      {label ? (
        <AppText className="shrink text-[15px] font-medium">{label}</AppText>
      ) : null}
      <AppInput
        {...field}
        // The kit's own input still names its ref by the old class.
        ref={box as never}
        textAlignVertical={multiline ? "top" : undefined}
        style={tall}
        className={multiline ? cn("h-auto py-2", fills && "flex-1") : undefined}
      />
    </View>
  );
};

/**
 * `@zerolux/ui`'s components on the phone, in the app's own design: what an extension's
 * native view draws with.
 */
export const uiComponents: UiComponents = {
  Stack: function Stack({
    direction = "column",
    gap = 12,
    align,
    justify,
    children,
  }) {
    const { grows, claim } = useHolder();
    return (
      <View
        style={{
          flexDirection: direction,
          gap,
          alignItems:
            align === "start"
              ? "flex-start"
              : align === "end"
                ? "flex-end"
                : align === "center"
                  ? "center"
                  : direction === "row"
                    ? "center"
                    : "stretch",
          justifyContent:
            justify === "between"
              ? "space-between"
              : justify === "center"
                ? "center"
                : justify === "end"
                  ? "flex-end"
                  : "flex-start",
          // A row gives actions their own line before a long name can crowd them out.
          ...(direction === "row" && { flexWrap: "wrap", maxWidth: "100%" }),
          ...(grows && { flexGrow: 1, flexShrink: 1 }),
        }}
      >
        <Grows.Provider value={claim}>{children}</Grows.Provider>
      </View>
    );
  },
  Text: ({ tone = "default", size = "md", mono = false, children }) => (
    <AppText
      className={cn(
        size === "sm"
          ? "text-[14.5px] leading-[19px]"
          : "text-[15.5px] leading-[22px]",
        mono && "font-mono",
        textTone[tone],
      )}
    >
      {children}
    </AppText>
  ),
  Heading: ({ level = 2, children }) => (
    <AppText
      accessibilityRole="header"
      className={cn(
        "font-semibold",
        level === 1 ? "text-xl" : level === 2 ? "text-lg" : "text-base",
      )}
    >
      {children}
    </AppText>
  ),
  Markdown: ({ children, size }) => <MessageBody text={children} size={size} />,
  Button,
  IconButton,
  Icon,
  Input,
  Select: ({ value, options, onChange, label, placeholder, disabled }) => (
    <SettingSelect
      label={label || placeholder || "Choose"}
      value={value}
      options={Object.fromEntries(options.map((o) => [o.value, o.label]))}
      onChange={onChange}
      placeholder={placeholder}
      disabled={disabled}
    />
  ),
  Check,
  Switch: function Switch({ value, onChange, label, disabled }) {
    const rowTitle = useContext(RowTitle);
    return (
      <View className="flex-row items-center justify-between gap-3">
        {label ? (
          <AppText className="flex-1 text-[15.5px]">{label}</AppText>
        ) : null}
        <NativeSwitch
          value={value}
          onValueChange={onChange}
          disabled={disabled}
          accessibilityRole="switch"
          accessibilityState={{ checked: value, disabled }}
          accessibilityLabel={label || rowTitle}
        />
      </View>
    );
  },
  List,
  Item,
  ListItem: function ListItem({
    title,
    subtitle,
    leading,
    accessory,
    onPress,
    selected,
    menu,
  }) {
    const faint = String(useCSSVariable("--color-faint"));
    const body = (
      <>
        {leading}
        <View className="min-w-0 flex-1 gap-0.5">
          <AppText numberOfLines={2} className="text-[15.5px]">
            {title}
          </AppText>
          {subtitle ? (
            <AppText
              numberOfLines={2}
              className="text-[14.5px] text-muted-foreground"
            >
              {subtitle}
            </AppText>
          ) : null}
        </View>
        {onPress ? (
          <ChevronRightIcon
            style={mirror}
            color={faint}
            size={16}
            strokeWidth={1.5}
          />
        ) : null}
      </>
    );
    const row = "min-h-12 flex-row items-center gap-3 px-3.5 py-2.5";
    return (
      <View
        className={cn("flex-row items-center bg-card", selected && "bg-accent")}
      >
        <View className="flex-1">
          <RowMenu items={menu}>
            {onPress || menu?.length ? (
              <Pressable
                accessible={!!onPress}
                accessibilityRole="button"
                accessibilityLabel={[title, subtitle]
                  .filter(Boolean)
                  .join(", ")}
                accessibilityState={{ selected }}
                onPress={
                  onPress &&
                  (() => {
                    void Haptics.selectionAsync();
                    onPress();
                  })
                }
                className={cn(row, onPress && "active:bg-accent")}
              >
                {body}
              </Pressable>
            ) : (
              <View className={row}>{body}</View>
            )}
          </RowMenu>
        </View>
        {accessory ? (
          <View className="max-w-[45%] pe-3.5">
            <RowTitle.Provider value={title}>{accessory}</RowTitle.Provider>
          </View>
        ) : null}
      </View>
    );
  },
  Table,
  // A status as it always was; with a dot, a palette color or `accent`, a quiet chip.
  Badge: ({ tone = "default", dot, color, icon, children }) => {
    const colored = color === undefined ? undefined : palette[color];
    const chip = dot || !!colored || tone === "accent";
    return (
      <Fit>
        <View
          className={cn(
            "flex-row items-center gap-1.5 rounded-lg",
            chip ? "min-h-6 px-2" : "px-2 py-0.5",
            dot || tone === "accent"
              ? "bg-accent"
              : colored
                ? colored.tint
                : badgeTone[tone],
          )}
        >
          {dot ? (
            <View
              className={cn(
                "size-1.5 rounded-full",
                colored ? colored.dot : dotTone[tone],
              )}
            />
          ) : null}
          {icon ? (
            <Icon name={icon} size={12} tone={chip ? "muted" : tone} />
          ) : null}
          <AppText
            numberOfLines={1}
            className={cn(
              chip ? "text-[14px]" : "text-[13px]",
              dot || tone === "accent"
                ? "text-foreground/80"
                : colored
                  ? colored.ink
                  : tone === "default"
                    ? "text-muted-foreground"
                    : textTone[tone],
            )}
          >
            {children}
          </AppText>
        </View>
      </Fit>
    );
  },
  Divider: () => <View className="h-px bg-border" />,
  Empty: ({ icon, children }) =>
    icon ? (
      // The page itself is empty: said calmly, in its middle.
      <View className="items-center gap-4 px-6 py-24">
        <View className="size-16 items-center justify-center rounded-full bg-muted">
          <Icon name={icon} size={28} />
        </View>
        <AppText className="text-center text-[16px] text-muted-foreground">
          {children}
        </AppText>
      </View>
    ) : (
      <AppText className="py-6 text-center text-[15px] text-faint">
        {children}
      </AppText>
    ),
  // Carried in the view itself: nothing loads from outside.
  Image: ({ src, alt, height = 192 }) =>
    src.startsWith("data:image/") ? (
      <NativeImage
        source={{ uri: src }}
        accessibilityLabel={alt}
        resizeMode="contain"
        style={{ height }}
        className="w-full rounded-xl bg-muted"
      />
    ) : null,
  // Its menu is also available by long press.
  Card: ({ title, onPress, selected, menu, children }) => {
    const body = (
      <>
        {title ? (
          <View className="flex-row items-center gap-2">
            <AppText className="flex-1 text-[15.5px] font-semibold">
              {title}
            </AppText>
          </View>
        ) : null}
        {children}
      </>
    );
    const card = cn(
      "gap-3 rounded-xl border bg-card p-4",
      selected ? "border-primary bg-accent" : "border-border",
    );
    return (
      <RowMenu items={menu}>
        {onPress || menu?.length ? (
          <Pressable
            accessible={!!onPress}
            accessibilityRole="button"
            accessibilityLabel={title}
            accessibilityState={{ selected }}
            onPress={
              onPress &&
              (() => {
                void Haptics.selectionAsync();
                onPress();
              })
            }
            className={cn(card, onPress && "active:bg-accent")}
          >
            {body}
          </Pressable>
        ) : (
          <View className={card}>{body}</View>
        )}
      </RowMenu>
    );
  },
  Columns: function Columns({ children }) {
    const width = Math.min(useWindowDimensions().width * COLUMN, 340);
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={width + 12}
        decelerationRate="fast"
        contentContainerClassName="items-start gap-3"
      >
        {Children.toArray(children).map((column, i) => (
          <View key={i} style={{ width }}>
            {column}
          </View>
        ))}
      </ScrollView>
    );
  },
  // One at a time on a phone: the list, or what is open in it with the way back to the list.
  // Named as the screen already is, it leaves the name to the screen's bar and its way back
  // to the screen's back, which then returns to the list first.
  Split: function Split({
    label,
    actions,
    list,
    footer,
    detail,
    open,
    onBack,
  }) {
    const ink = String(useCSSVariable("--color-foreground"));
    const named = useContext(ScreenTitle) === label;
    usePreventRemove(open && named, onBack);
    useBack(open, onBack);
    if (!open)
      return (
        <View className="gap-3">
          {named && !actions ? null : (
            <View className="min-h-10 flex-row flex-wrap content-center items-center justify-between gap-2">
              {named ? (
                <View />
              ) : (
                <AppText
                  numberOfLines={1}
                  accessibilityRole="header"
                  className="shrink text-lg font-semibold"
                >
                  {label}
                </AppText>
              )}
              {actions ? (
                <View className="-me-2 max-w-full flex-row flex-wrap items-center">
                  {actions}
                </View>
              ) : null}
            </View>
          )}
          {list}
          {footer ? (
            <View className="mt-3 border-t border-border pt-3">{footer}</View>
          ) : null}
        </View>
      );
    return named ? (
      <>{detail}</>
    ) : (
      <View className="gap-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onBack}
          hitSlop={8}
          className="flex-row items-center gap-1 self-start active:opacity-60"
        >
          <ChevronLeftIcon
            style={mirror}
            color={ink}
            size={18}
            strokeWidth={1.75}
          />
          <AppText className="text-[15px] font-medium">{label}</AppText>
        </Pressable>
        {detail}
      </View>
    );
  },
  Section: ({ title, actions, children }) => (
    <View className="gap-2">
      <View className="min-h-10 flex-row flex-wrap content-center items-center justify-between gap-2">
        <AppText
          accessibilityRole="header"
          className="text-faint text-[13.5px]"
        >
          {title}
        </AppText>
        {actions ? (
          <View className="-me-2 max-w-full flex-row flex-wrap items-center">
            {actions}
          </View>
        ) : null}
      </View>
      {children}
    </View>
  ),
  // The title large and the way to it under it; beside it what it does, the rest in its "…";
  // what is open in it comes up as a sheet.
  Page: function Page({
    title,
    subtitle,
    search,
    actions,
    inspector,
    menu,
    children,
  }) {
    const faint = String(useCSSVariable("--color-faint"));
    const [choosing, setChoosing] = useState(false);
    const large = useWindowDimensions().fontScale > 1.3;
    const crumbs = typeof title === "string" ? [] : title;
    const current = typeof title === "string" ? title : crumbs.at(-1)?.title;
    const named = useContext(ScreenTitle) === current && crumbs.length < 2;
    const ancestors = crumbs.slice(0, -1);
    const { tabs, shown, more } = headerParts(actions, menu);
    return (
      <View className="gap-3">
        {!named || subtitle || shown.length || more.length ? (
          <View className={cn("gap-2", !large && "flex-row items-start")}>
            <View className={cn("min-w-0 gap-0.5", !large && "flex-1")}>
              {!named ? (
                // One line, whatever is beside it: smaller when it must, then cut short.
                // Read much larger, it takes the lines it needs.
                <AppText
                  accessibilityRole="header"
                  numberOfLines={1}
                  adjustsFontSizeToFit={!large}
                  minimumFontScale={0.7}
                  className="text-[28px] font-semibold tracking-tight"
                >
                  {current}
                </AppText>
              ) : null}
              {ancestors.length ? (
                <View className="flex-row flex-wrap items-center gap-1">
                  {ancestors.map((crumb, i) => (
                    <View
                      key={i}
                      className="max-w-full flex-row items-center gap-1"
                    >
                      {i ? (
                        <ChevronRightIcon
                          style={mirror}
                          color={faint}
                          size={13}
                          strokeWidth={1.5}
                        />
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{
                          disabled: !crumb.onPress,
                        }}
                        disabled={!crumb.onPress}
                        onPress={crumb.onPress}
                        hitSlop={6}
                        className="shrink active:opacity-60"
                      >
                        <AppText className="shrink text-[14.5px] text-muted-foreground">
                          {crumb.title}
                        </AppText>
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}
              {subtitle ? (
                <AppText className="text-[14.5px] text-muted-foreground">
                  {subtitle}
                </AppText>
              ) : null}
            </View>
            {shown.length || more.length ? (
              <View className="-me-2 max-w-full flex-row flex-wrap items-center gap-1 pt-0.5">
                {shown}
                {more.length ? <Menu label="More" items={more} /> : null}
              </View>
            ) : null}
          </View>
        ) : null}
        {tabs}
        {search ? (
          <SearchField
            value={search.value}
            onChange={search.onChange}
            label={search.placeholder}
          />
        ) : null}
        <Choosing.Provider value={setChoosing}>{children}</Choosing.Provider>
        {inspector && !choosing ? (
          <Inspector {...inspector} back={current} />
        ) : null}
      </View>
    );
  },
  FolderInput,
  DateInput,
  Menu,
  FileButton,
  // Nothing is dragged onto a phone's view.
  DropZone: ({ children }) => <>{children}</>,
  Tabs,
  Sheet,
  Diff,
  Spinner: function Spinner({ size = "md" }) {
    const muted = String(useCSSVariable("--color-muted-foreground"));
    return (
      <Fit>
        <ActivityIndicator
          size={size === "sm" ? "small" : "large"}
          color={muted}
        />
      </Fit>
    );
  },
  Avatar: function Avatar(props) {
    const { actors } = useSession();
    const size = props.size ?? "md";
    if (props.actorId === undefined)
      return <PersonMark name={props.name} email={props.email} size={size} />;
    const actor = actors.find((a) => a.id === props.actorId);
    return (
      <ActorMark
        kind={actor?.kind === "human" ? "human" : "agent"}
        name={actor?.name ?? "?"}
        size={size}
      />
    );
  },
  Html,
  TokenInput,
  // Phones show no keys.
  Kbd: () => null,
  TimeGrid,
  MonthGrid,
  MiniMonth,
};
