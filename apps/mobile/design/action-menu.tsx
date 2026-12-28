// The system's menus, drawn as iOS 26 draws them: glass by what was pressed, one group under
// another, a submenu in the menu's own place.
import { Link } from "expo-router";
import type { Href } from "expo-router";
import * as Lucide from "lucide-react-native";
import { cloneElement, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useCSSVariable } from "uniwind";
import type { MenuEntry, MenuItem, MenuProps } from "@zerolux/ui";
import { fileSources } from "@/components/pick-files";
import { Icon, IconButton } from "@/components/ui-icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const submenu = (item: MenuItem) =>
  item.onFiles ? fileSources(Boolean(item.multiple), item.onFiles) : item.items;
const groups = (entries: MenuEntry[]) => {
  const list: { title?: string; items: MenuItem[] }[] = [{ items: [] }];
  for (const entry of entries)
    if ("divider" in entry) list.push({ items: [] });
    else if ("section" in entry)
      list.push({ title: (entry as any).section, items: [] });
    else list.at(-1)!.items.push(entry as MenuItem);
  return list.filter((group) => group.items.length);
};
type Point = { x: number; y: number };

function Glass({
  entries,
  at,
  onClose,
}: {
  entries: MenuEntry[];
  at: Point;
  onClose: () => void;
}) {
  const [ink, faint, card, line] = useCSSVariable([
    "--color-foreground",
    "--color-faint",
    "--color-popover",
    "--color-border",
  ]).map(String);
  const [trail, setTrail] = useState<{ title: string; items: MenuEntry[] }[]>(
    [],
  );
  const open = trail.at(-1);
  const width = 250;
  const low = at.y > innerHeight * 0.55;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <Pressable
        accessibilityLabel="Close"
        onPress={onClose}
        style={{ flex: 1 }}
      >
        <View
          accessibilityRole="menu"
          style={
            {
              position: "absolute",
              left: Math.min(
                Math.max(at.x - width / 2, 12),
                innerWidth - width - 12,
              ),
              ...(low ? { bottom: innerHeight - at.y + 8 } : { top: at.y + 8 }),
              width,
              maxHeight: low ? at.y - 70 : innerHeight - at.y - 50,
              borderRadius: 22,
              overflow: "hidden",
              borderWidth: 0.5,
              borderColor: line,
              backgroundColor: `color-mix(in oklab, ${card} 88%, transparent)`,
              backdropFilter: "blur(30px) saturate(1.7)",
              boxShadow: "0 14px 50px rgb(0 0 0 / .24)",
            } as object
          }
        >
          <ScrollView contentContainerStyle={{ paddingVertical: 7 }}>
            {open ? (
              <Pressable
                accessibilityRole="menuitem"
                accessibilityLabel="Back"
                onPress={() => setTrail(trail.slice(0, -1))}
                className="min-h-10 flex-row items-center gap-3 px-4 active:bg-accent"
              >
                <Lucide.ChevronLeftIcon color={ink} size={18} strokeWidth={2} />
                <Text className="flex-1 text-[15px] font-semibold">
                  {open.title}
                </Text>
              </Pressable>
            ) : null}
            {groups(open?.items ?? entries).map((group, i) => (
              <View key={i}>
                {i > 0 || open ? (
                  <View className="mx-4 my-1.5 h-px bg-border" />
                ) : null}
                {group.title ? (
                  <Text className="px-4 pt-1 pb-0.5 text-[12.5px] text-faint">
                    {group.title}
                  </Text>
                ) : null}
                {group.items.map((item) => (
                  <Pressable
                    key={item.title}
                    accessibilityRole="menuitem"
                    accessibilityLabel={item.title}
                    accessibilityState={{
                      disabled: item.disabled,
                      checked: item.checked,
                    }}
                    disabled={item.disabled}
                    onPress={(event) => {
                      event.stopPropagation();
                      const opens = submenu(item);
                      if (opens)
                        return setTrail([...trail, { ...item, items: opens }]);
                      onClose();
                      item.onPress?.();
                    }}
                    className={cn(
                      "min-h-10.5 flex-row items-center gap-3 px-4 active:bg-accent",
                      item.disabled && "opacity-35",
                    )}
                  >
                    <View className="w-5 items-center">
                      {item.checked ? (
                        <Lucide.CheckIcon
                          color={ink}
                          size={17}
                          strokeWidth={2.2}
                        />
                      ) : item.icon ? (
                        <Icon
                          name={item.icon}
                          tone={item.tone === "danger" ? "danger" : "default"}
                        />
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={2}
                      className={cn(
                        "flex-1 text-[15.5px] leading-5",
                        item.tone === "danger" && "text-destructive",
                      )}
                    >
                      {item.title}
                    </Text>
                    {submenu(item) ? (
                      <Lucide.ChevronRightIcon
                        color={faint}
                        size={16}
                        strokeWidth={2}
                      />
                    ) : null}
                  </Pressable>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

function useGlass() {
  const [shown, setShown] = useState<{ entries: MenuEntry[]; at: Point }>();
  return {
    open: (entries: MenuEntry[], at: Point) => setShown({ entries, at }),
    menu: shown ? (
      <Glass {...shown} onClose={() => setShown(undefined)} />
    ) : null,
  };
}
const point = (event: any): Point => {
  const r = event?.currentTarget?.getBoundingClientRect?.();
  if (r && r.height < 90)
    return {
      x: r.x + r.width / 2,
      y: r.y > innerHeight * 0.55 ? r.y : r.y + r.height,
    };
  const touch = event?.nativeEvent ?? {};
  return {
    x: touch.pageX ?? innerWidth / 2,
    y: touch.pageY ?? innerHeight / 2,
  };
};

export const linkEntries = (_: MenuEntry[]): ReactElement[] => [];

export function MenuLink({
  href,
  menu,
  className,
  children,
}: {
  href: Href;
  menu: MenuEntry[];
  className?: string;
  children: ReactNode;
}) {
  const { open, menu: glass } = useGlass();
  return (
    <>
      <Link href={href} asChild>
        <Pressable
          accessibilityRole="button"
          onLongPress={
            menu.length ? (event) => open(menu, point(event)) : undefined
          }
          {...({ onContextMenu: held(menu, open) } as object)}
          className={className}
        >
          {children}
        </Pressable>
      </Link>
      {glass}
    </>
  );
}
/** With a mouse, the second button is a long press. */
const held =
  (menu: MenuEntry[], open: (entries: MenuEntry[], at: Point) => void) =>
  (event: any) => {
    if (!menu.length) return;
    event.preventDefault();
    open(menu, { x: event.clientX, y: event.clientY });
  };

export function useActionSheet() {
  const { open, menu } = useGlass();
  return {
    show: (items: MenuItem[]) =>
      open(items, { x: innerWidth / 2, y: innerHeight - 60 }),
    sheet: menu,
  };
}

export function Menu({ label, icon = "ellipsis", items }: MenuProps) {
  const { open, menu } = useGlass();
  const box = useRef<any>(null);
  return (
    <>
      <View ref={box}>
        <IconButton
          icon={icon}
          label={label}
          onPress={() => open(items, point({ currentTarget: box.current }))}
        />
      </View>
      {menu}
    </>
  );
}

export function ChoicePill({
  label,
  value,
  items,
}: {
  label: string;
  value: string;
  items: MenuItem[];
}) {
  const { open, menu } = useGlass();
  const muted = String(useCSSVariable("--color-muted-foreground"));
  const choices = items.length > 1;
  return (
    <>
      <Pressable
        disabled={!choices}
        onPress={(event) => open(items, point(event))}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: value }}
        className="ml-1 h-8 min-w-0 shrink flex-row items-center gap-1.5 rounded-md bg-muted px-2.5 active:opacity-70"
      >
        <Text numberOfLines={1} className="shrink text-[13px] font-medium">
          {value}
        </Text>
        {choices ? (
          <Lucide.ChevronDownIcon color={muted} size={14} strokeWidth={2} />
        ) : null}
      </Pressable>
      {menu}
    </>
  );
}

export function RowMenu({
  items,
  children,
}: {
  items?: MenuEntry[];
  children: ReactElement<any>;
}) {
  const { open, menu } = useGlass();
  if (!items?.length) return children;
  return (
    <>
      {cloneElement(children, {
        onLongPress: (event: any) => open(items, point(event)),
        onContextMenu: held(items, open),
      })}
      {menu}
    </>
  );
}

export function BarAction({
  item,
  off = false,
}: {
  item: MenuItem;
  off?: boolean;
}) {
  const { open, menu } = useGlass();
  const danger = item.tone === "danger";
  const blocked = off || item.disabled;
  const opens = submenu(item);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        onPress={(event) =>
          opens ? open(opens, point(event)) : item.onPress?.()
        }
        className={cn(
          "min-w-16 items-center gap-1 py-1.5 active:opacity-60",
          blocked && "opacity-40",
        )}
      >
        <Icon
          name={item.icon ?? "ellipsis"}
          tone={danger ? "danger" : "default"}
        />
        <Text className={cn("text-[11px]", danger && "text-destructive")}>
          {item.title}
        </Text>
      </Pressable>
      {menu}
    </>
  );
}
