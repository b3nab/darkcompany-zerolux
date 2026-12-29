import { useScreenReader } from "@/src/screen-reader";
import {
  Button as NativeButton,
  ContextMenu,
  HStack,
  Host,
  Image as NativeImage,
  Menu as NativeMenu,
  RNHostView,
  Section as NativeSection,
  Text as NativeText,
  Toggle,
  VStack,
} from "@expo/ui/swift-ui";
import {
  lineLimit,
  accessibilityLabel,
  accessibilityValue,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
  frame,
  labelStyle,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import * as Haptics from "expo-haptics";
import { Link } from "expo-router";
import type { Href } from "expo-router";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "lucide-react-native";
import { cloneElement, useState } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import {
  ActionSheetIOS,
  Modal,
  PixelRatio,
  Platform,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import type { MenuEntry, MenuItem, MenuProps, RowAction } from "@zerolux/ui";
import { fileSources } from "@/components/pick-files";
import { Icon } from "@/components/ui-icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { mirror } from "@/src/direction";
import { useTheme } from "../src/theme";

type Symbol = NonNullable<ComponentProps<typeof NativeButton>["systemImage"]>;

/** The SF Symbols for the Lucide icons menus use; one not here shows no icon. */
const symbols: Record<string, Symbol> = {
  ellipsis: "ellipsis",
  plus: "plus",
  check: "checkmark",
  x: "xmark",
  eye: "eye",
  "eye-off": "eye.slash",
  download: "arrow.down.circle",
  upload: "arrow.up.circle",
  share: "square.and.arrow.up",
  "share-2": "square.and.arrow.up",
  "message-square-share": "bubble.left.and.text.bubble.right",
  pencil: "pencil",
  "square-pen": "square.and.pencil",
  folder: "folder",
  "folder-closed": "folder",
  "folder-input": "folder",
  "folder-plus": "folder.badge.plus",
  file: "doc",
  "file-text": "doc.text",
  copy: "doc.on.doc",
  link: "link",
  "external-link": "arrow.up.right.square",
  "trash-2": "trash",
  trash: "trash",
  pin: "pin",
  "pin-off": "pin.slash",
  archive: "archivebox",
  "archive-restore": "tray.and.arrow.up",
  "git-fork": "arrow.triangle.branch",
  "message-square": "message",
  phone: "phone",
  pause: "pause",
  play: "play",
  "user-plus": "person.badge.plus",
  user: "person",
  users: "person.2",
  square: "stop",
  "rotate-cw": "arrow.clockwise",
  "rotate-ccw": "arrow.counterclockwise",
  "refresh-cw": "arrow.clockwise",
  power: "power",
  "power-off": "power",
  "arrow-up-down": "arrow.up.arrow.down",
  "circle-check": "checkmark.circle",
  list: "list.bullet",
  "layout-grid": "square.grid.2x2",
  "list-filter": "line.3.horizontal.decrease",
  settings: "gearshape",
  send: "paperplane",
  "flask-conical": "flask",
  info: "info.circle",
  "file-search": "doc.text.magnifyingglass",
  activity: "waveform.path.ecg",
  "package-check": "shippingbox",
  puzzle: "puzzlepiece",
  "git-branch": "arrow.branch",
  star: "star",
  tag: "tag",
  calendar: "calendar",
  flag: "flag",
  house: "house",
  image: "photo",
  camera: "camera",
  "folder-open": "folder",
  "corner-left-up": "arrow.turn.left.up",
  "panel-right-open": "sidebar.right",
  "user-round": "person.crop.circle",
  minus: "minus",
  circle: "circle",
  "circle-dashed": "circle.dashed",
  "circle-dot": "circle.inset.filled",
  "circle-x": "xmark.circle",
  contrast: "circle.lefthalf.filled",
  "octagon-alert": "exclamationmark.octagon",
  "signal-high": "cellularbars",
  "signal-medium": "cellularbars",
  "signal-low": "cellularbars",
  "arrow-right-left": "arrow.left.arrow.right",
  "log-out": "rectangle.portrait.and.arrow.right",
  "chevron-up": "chevron.up",
  "chevron-down": "chevron.down",
  "message-circle-question": "questionmark.bubble",
  "square-terminal": "terminal",
  "rows-3": "line.3.horizontal",
};
const symbol = (icon?: string) => (icon ? symbols[icon] : undefined);

/** A menu's entries in their groups: a line or a group's name starts the next. */
function groups(entries: MenuEntry[]) {
  const all: { title?: string; items: MenuItem[] }[] = [{ items: [] }];
  for (const entry of entries)
    if ("divider" in entry) all.push({ items: [] });
    else if ("section" in entry) all.push({ title: entry.section, items: [] });
    else all[all.length - 1]!.items.push(entry);
  return all.filter((group) => group.items.length);
}

/** What a row opens instead of doing something: its submenu, or where files are picked from. */
const submenu = (item: MenuItem) =>
  item.onFiles ? fileSources(Boolean(item.multiple), item.onFiles) : item.items;

/** The entries as iOS draws a menu: its groups, submenus, a check by the choice made. */
function NativeEntries({ entries }: { entries: MenuEntry[] }) {
  return groups(entries).map((group, i) => (
    <NativeSection key={i} title={group.title}>
      {group.items.map((item) => {
        const off = item.disabled ? [disabled()] : undefined;
        const opens = submenu(item);
        return opens ? (
          <NativeMenu
            key={item.title}
            label={item.title}
            systemImage={symbol(item.icon)}
            modifiers={off}
          >
            <NativeEntries entries={opens} />
          </NativeMenu>
        ) : item.checked !== undefined ? (
          <Toggle
            key={item.title}
            label={item.title}
            systemImage={symbol(item.icon)}
            isOn={item.checked}
            onIsOnChange={() => item.onPress?.()}
            modifiers={off}
          />
        ) : (
          <NativeButton
            key={item.title}
            label={item.title}
            systemImage={symbol(item.icon)}
            role={item.tone === "danger" ? "destructive" : undefined}
            onPress={() => item.onPress?.()}
            modifiers={off}
          />
        );
      })}
    </NativeSection>
  ));
}

/** Android's sheet of a menu, from the bottom: its groups, and a submenu in its place. */
function ActionSheet({
  entries,
  onClose,
}: {
  entries: MenuEntry[];
  onClose: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  const ink = String(useCSSVariable("--color-foreground"));
  const faint = String(useCSSVariable("--color-faint"));
  const [trail, setTrail] = useState<{ title: string; items: MenuEntry[] }[]>(
    [],
  );
  const open = trail[trail.length - 1];
  const up = () => setTrail(trail.slice(0, -1));
  return (
    <Modal
      transparent
      visible
      animationType="fade"
      onRequestClose={open ? up : onClose}
    >
      <View className="flex-1 justify-end bg-black/40">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
          className="absolute inset-0"
        />
        <ScrollView
          key={trail.length}
          className="max-h-[90%] grow-0 rounded-t-2xl bg-card"
          contentContainerStyle={{ paddingTop: 8, paddingBottom: bottom + 8 }}
          keyboardShouldPersistTaps="handled"
        >
          {open ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={up}
              className="min-h-12 flex-row items-center gap-2 border-b border-border px-4 active:bg-accent"
            >
              <ChevronLeftIcon
                style={mirror}
                color={ink}
                size={20}
                strokeWidth={1.5}
              />
              <Text className="flex-1 text-base font-semibold">
                {open.title}
              </Text>
            </Pressable>
          ) : null}
          {groups(open?.items ?? entries).map((group, i) => (
            <View
              key={i}
              className={cn(i > 0 && "mt-1 border-t border-border pt-1")}
            >
              {group.title ? (
                <Text
                  accessibilityRole="header"
                  className="px-5 pt-2 pb-1 font-mono text-[11px] tracking-wider text-faint uppercase"
                >
                  {group.title}
                </Text>
              ) : null}
              {group.items.map((item) => (
                <Pressable
                  key={item.title}
                  accessibilityRole={
                    item.checked === undefined ? "button" : "checkbox"
                  }
                  accessibilityLabel={item.title}
                  accessibilityState={{
                    disabled: item.disabled,
                    checked: item.checked,
                    expanded: item.items || item.onFiles ? false : undefined,
                  }}
                  disabled={item.disabled}
                  onPress={() => {
                    const opens = submenu(item);
                    if (opens)
                      return setTrail([...trail, { ...item, items: opens }]);
                    onClose();
                    item.onPress?.();
                  }}
                  className={cn(
                    "min-h-12 flex-row items-center gap-3 px-5 active:bg-accent",
                    item.disabled && "opacity-40",
                  )}
                >
                  {item.icon ? (
                    <Icon
                      name={item.icon}
                      tone={item.tone === "danger" ? "danger" : "default"}
                    />
                  ) : null}
                  <Text
                    className={cn(
                      "flex-1 text-base",
                      item.tone === "danger" && "text-destructive",
                    )}
                  >
                    {item.title}
                  </Text>
                  {item.checked ? (
                    <CheckIcon color={ink} size={18} strokeWidth={1.75} />
                  ) : submenu(item) ? (
                    <ChevronRightIcon
                      style={mirror}
                      color={faint}
                      size={18}
                      strokeWidth={1.5}
                    />
                  ) : null}
                </Pressable>
              ))}
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            className="mt-1 min-h-12 justify-center border-t border-border px-5 active:bg-accent"
          >
            <Text className="text-base font-medium">Cancel</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

/**
 * The entries as the children of expo-router's `Link.Menu`, the system's menu over a link's
 * preview: its groups inline, submenus, a check by the choice made.
 */
const linkEntries = (entries: MenuEntry[]): ReactElement[] =>
  groups(entries).map((group, i) => (
    <Link.Menu key={i} title={group.title ?? ""} displayInline>
      {group.items.map((item) => {
        const opens = submenu(item);
        return opens ? (
          <Link.Menu
            key={item.title}
            title={item.title}
            icon={symbol(item.icon)}
          >
            {linkEntries(opens)}
          </Link.Menu>
        ) : (
          <Link.MenuAction
            key={item.title}
            icon={symbol(item.icon)}
            isOn={item.checked}
            destructive={item.tone === "danger"}
            disabled={item.disabled}
            onPress={() => item.onPress?.()}
          >
            {item.title}
          </Link.MenuAction>
        );
      })}
    </Link.Menu>
  ));

/** A row's menu; where the screen is read aloud, what its swipes do is there too. */
function useRowEntries(items: MenuEntry[], actions: RowAction[] = []) {
  if (!useScreenReader()) return items;
  const extra = actions
    .filter(
      ({ label }) =>
        !items.some(
          (item) =>
            "title" in item &&
            !item.disabled &&
            item.onPress &&
            item.title === label,
        ),
    )
    .map(({ label, ...action }) => ({ ...action, title: label }));
  return extra.length
    ? [...extra, { divider: true } as const, ...items]
    : items;
}

/** Beside a hold's menu, a button for it where the screen is read aloud. */
function WithMenu({
  items,
  label,
  children,
}: {
  items: MenuEntry[];
  label?: string;
  children: ReactNode;
}) {
  if (!useScreenReader()) return children;
  return (
    <View className="flex-row items-center">
      <View className="min-w-0 flex-1">{children}</View>
      <Menu label={label ? `Actions for ${label}` : "Actions"} items={items} />
    </View>
  );
}

/**
 * A row that opens a screen, its menu a long press away: on iOS the system's menu over a
 * preview of that screen, on Android the app's sheet.
 */
export function MenuLink({
  href,
  label,
  menu: items,
  actions,
  className,
  children,
}: {
  href: Href;
  label: string;
  menu: MenuEntry[];
  actions: RowAction[];
  className?: string;
  children: ReactNode;
}) {
  const { open, sheet } = useSheet();
  const menu = useRowEntries(items, actions);
  const link = (
    <>
      <Link href={href} asChild>
        <Link.Trigger>
          <Pressable
            accessibilityRole="link"
            onLongPress={
              Platform.OS === "ios" || !menu.length
                ? undefined
                : () => open(menu)
            }
            className={className}
          >
            {children}
          </Pressable>
        </Link.Trigger>
        {Platform.OS === "ios" && menu.length ? (
          <Link.Menu>{linkEntries(menu)}</Link.Menu>
        ) : null}
      </Link>
      {sheet}
    </>
  );
  return menu.length ? (
    <WithMenu items={menu} label={label}>
      {link}
    </WithMenu>
  ) : (
    link
  );
}

/** The app's sheet of a menu: `sheet` goes in the tree. */
function useSheet() {
  const [shown, setShown] = useState<MenuEntry[]>();
  return {
    open: (entries: MenuEntry[]) => {
      void Haptics.selectionAsync();
      setShown(entries);
    },
    sheet: shown ? (
      <ActionSheet entries={shown} onClose={() => setShown(undefined)} />
    ) : null,
  };
}

/**
 * A sheet of actions to show: iOS's own action sheet, or a sheet of the app's on Android.
 * `sheet` goes in the tree for Android's.
 */
export function useActionSheet() {
  const { open, sheet } = useSheet();
  const show = (items: MenuItem[]) => {
    if (Platform.OS !== "ios") return open(items);
    void Haptics.selectionAsync();
    const marked = (is: (item: MenuItem) => boolean) =>
      items.flatMap((item, index) => (is(item) ? [index] : []));
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...items.map((item) => item.title), "Cancel"],
        cancelButtonIndex: items.length,
        destructiveButtonIndex: marked((item) => item.tone === "danger"),
        disabledButtonIndices: marked((item) => Boolean(item.disabled)),
      },
      (index) => items[index]?.onPress?.(),
    );
  };
  return { show, sheet };
}

/** What can be done with something, behind one button: iOS's own menu, or the app's sheet. */
export function Menu({ label, icon = "ellipsis", items }: MenuProps) {
  const { resolved } = useTheme();
  const { open, sheet } = useSheet();
  if (Platform.OS === "ios")
    return (
      <Host matchContents colorScheme={resolved}>
        <NativeMenu
          label={label}
          systemImage={symbol(icon) ?? "ellipsis"}
          modifiers={[
            accessibilityLabel(label),
            ...(!items.length ? [disabled()] : []),
            labelStyle("iconOnly"),
            foregroundStyle({ type: "hierarchical", style: "secondary" }),
            frame({ width: 40, height: 40 }),
          ]}
        >
          <NativeEntries entries={items} />
        </NativeMenu>
      </Host>
    );
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: !!sheet, disabled: !items.length }}
        disabled={!items.length}
        onPress={() => open(items)}
        hitSlop={4}
        className="size-10 items-center justify-center rounded-2xl active:bg-accent"
      >
        <Icon name={icon} />
      </Pressable>
      {sheet}
    </>
  );
}

/**
 * A choice shown by its value, as a pill beside a box's "+": with others to choose from, they
 * are a tap away, in iOS's own menu or the app's sheet, a check by the one chosen.
 */
export function ChoicePill({
  label,
  value,
  items,
}: {
  label: string;
  value: string;
  items: MenuItem[];
}) {
  const { resolved } = useTheme();
  const { open, sheet } = useSheet();
  const [ink, muted, sans] = useCSSVariable([
    "--color-foreground",
    "--color-muted-foreground",
    "--font-sans",
  ]).map(String);
  const choices = items.length > 1;
  if (Platform.OS === "ios" && choices)
    return (
      <View className="min-w-0 shrink">
        <Host matchContents colorScheme={resolved}>
          <NativeMenu
            label={
              <HStack
                spacing={6}
                modifiers={[
                  padding({ horizontal: 8 }),
                  frame({ minHeight: 36 }),
                ]}
              >
                <NativeText
                  modifiers={[
                    font({
                      family: sans.replace(/["']/g, ""),
                      size: 14.5,
                    }),
                    foregroundStyle(ink),
                    ...(PixelRatio.getFontScale() > 1.3 ? [] : [lineLimit(1)]),
                  ]}
                >
                  {value}
                </NativeText>
                <NativeImage
                  systemName="chevron.down"
                  size={11}
                  color={muted}
                />
              </HStack>
            }
            modifiers={[accessibilityLabel(label), accessibilityValue(value)]}
          >
            <NativeEntries entries={items} />
          </NativeMenu>
        </Host>
      </View>
    );
  return (
    <>
      <Pressable
        disabled={!choices}
        onPress={() => open(items)}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !choices, expanded: !!sheet }}
        accessibilityValue={{ text: value }}
        className="min-h-9 min-w-0 shrink flex-row items-center gap-1 rounded-full px-2 active:bg-accent"
      >
        <Text numberOfLines={1} className="shrink text-[14.5px]">
          {value}
        </Text>
        {choices ? (
          <ChevronDownIcon color={muted} size={14} strokeWidth={2} />
        ) : null}
      </Pressable>
      {sheet}
    </>
  );
}

/**
 * Something with its actions a long press away: iOS's own context menu, lifting it over the
 * rest; on Android, the app's sheet, opened by the child's own `onLongPress`, as a
 * Pressable takes it. A tap stays its own.
 */
export function RowMenu({
  items = [],
  actions,
  children,
}: {
  items?: MenuEntry[];
  actions?: RowAction[];
  children: ReactElement<{
    accessibilityLabel?: string;
    onLongPress?: () => void;
  }>;
}) {
  const { resolved } = useTheme();
  const { open, sheet } = useSheet();
  const menu = useRowEntries(items, actions);
  if (!menu.length) return children;
  return (
    <WithMenu items={menu} label={children.props.accessibilityLabel}>
      {Platform.OS !== "ios" ? (
        <>
          {cloneElement(children, { onLongPress: () => open(menu) })}
          {sheet}
        </>
      ) : (
        <Host matchContents={{ vertical: true }} colorScheme={resolved}>
          <ContextMenu>
            <ContextMenu.Items>
              <NativeEntries entries={menu} />
            </ContextMenu.Items>
            <ContextMenu.Trigger>
              {/* Laid out in the host's width, as Expo's own MenuView does: text wraps in it. */}
              <RNHostView matchContents={{ vertical: true }} boundedByHost>
                {children}
              </RNHostView>
            </ContextMenu.Trigger>
          </ContextMenu>
        </Host>
      )}
    </WithMenu>
  );
}

/**
 * One of the actions along a bar, its icon over its title, as iOS's toolbars hold them: one
 * with a submenu opens it.
 */
export function BarAction({
  item,
  off = false,
}: {
  item: MenuItem;
  /** Nothing to act on yet. */
  off?: boolean;
}) {
  const { resolved } = useTheme();
  const { open, sheet } = useSheet();
  const danger = item.tone === "danger";
  const blocked = off || item.disabled;
  const opens = submenu(item);
  if (Platform.OS === "ios") {
    const look = [
      accessibilityLabel(item.title),
      buttonStyle("plain"),
      foregroundStyle(
        blocked
          ? { type: "hierarchical", style: "tertiary" }
          : danger
            ? "red"
            : { type: "hierarchical", style: "primary" },
      ),
      frame({ minWidth: 64 }),
      ...(blocked ? [disabled()] : []),
    ];
    const label = (
      <VStack spacing={4}>
        <NativeImage
          systemName={symbol(item.icon) ?? "ellipsis"}
          size={20}
          modifiers={[frame({ height: 26 })]}
        />
        <NativeText modifiers={[font({ size: 11 })]}>{item.title}</NativeText>
      </VStack>
    );
    return (
      <Host matchContents colorScheme={resolved}>
        {opens ? (
          <NativeMenu label={label} modifiers={look}>
            <NativeEntries entries={opens} />
          </NativeMenu>
        ) : (
          <NativeButton onPress={() => item.onPress?.()} modifiers={look}>
            {label}
          </NativeButton>
        )}
      </Host>
    );
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.title}
        accessibilityState={{
          disabled: blocked,
          expanded: opens ? !!sheet : undefined,
        }}
        disabled={blocked}
        onPress={() => (opens ? open(opens) : item.onPress?.())}
        className={cn(
          "min-w-0 shrink items-center gap-1 px-2 py-1.5 active:opacity-60",
          blocked && "opacity-40",
        )}
      >
        <Icon
          name={item.icon ?? "ellipsis"}
          tone={danger ? "danger" : "default"}
        />
        <Text
          className={cn(
            "text-center text-[11px]",
            danger && "text-destructive",
          )}
        >
          {item.title}
        </Text>
      </Pressable>
      {sheet}
    </>
  );
}
