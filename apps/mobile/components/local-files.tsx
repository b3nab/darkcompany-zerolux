import { createContext, use, useRef, useState } from "react";
import { Alert, Image, Modal, Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { mirror } from "@/src/direction";
import type { LucideIcon } from "lucide-react-native";
import {
  ImageIcon,
  XIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ZoomInIcon,
  ZoomOutIcon,
  ChevronRightIcon,
  ChevronLeftIcon,
  CopyIcon,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { localImage, localPath, sessionMedia } from "@zerolux/chat";
import { Text } from "@/components/ui/text";

/** The session whose text names files on its computer: its ID, its folder there, its kernel. */
export const SessionFiles = createContext<
  { sessionId: string; folder: string; kernel: string } | undefined
>(undefined);

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

/**
 * What a session's text can do with the files it names: show an image from the kernel, and
 * open a file, an image whole, another file in the session's file viewer when it is in the
 * session's folder, else its path to copy. None outside a session.
 */
export function useLocalFiles() {
  const files = use(SessionFiles);
  const router = useRouter();
  const [viewing, setViewing] = useState<{ paths: string[]; at: number }>();
  if (!files) return undefined;
  const inFolder = (path: string) => {
    const folder = files.folder.replace(/\/+$/, "");
    if (path.startsWith(`${folder}/`)) return path.slice(folder.length + 1);
    if (path.startsWith("./")) return path.slice(2);
    return /^(?:\/|~|\.\.\/|[a-z]:[\\/])/i.test(path) ? undefined : path;
  };
  return {
    source: (path: string) => sessionMedia(files.sessionId, path, files.kernel),
    /**
     * Opens a file the text names, on the line it points at; an image among `paths`, to go
     * from one to the next.
     */
    open: (path: string, paths: string[] = [path], line?: number) => {
      if (localImage(path))
        return setViewing({ paths, at: Math.max(0, paths.indexOf(path)) });
      const inside = inFolder(path);
      if (inside)
        return router.push({
          pathname: "/file/[id]",
          params: {
            id: files.sessionId,
            path: inside,
            ...(line ? { line: String(line) } : {}),
          },
        });
      Alert.alert(baseName(path), path, [
        { text: "Cancel", style: "cancel" },
        {
          text: "Copy path",
          onPress: () => void Clipboard.setStringAsync(path),
        },
      ]);
    },
    viewer: viewing ? (
      <ImageViewer
        sessionId={files.sessionId}
        kernel={files.kernel}
        paths={viewing.paths}
        at={viewing.at}
        close={() => setViewing(undefined)}
      />
    ) : null,
  };
}

/**
 * The images a piece of a session's text names on its computer, each small with its name; a
 * tap shows it whole. One the kernel cannot give stays its name and path, never a broken image.
 */
export function LocalImages({
  paths,
  open,
}: {
  paths: string[];
  open: (path: string, paths: string[]) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="gap-2 py-1"
    >
      {paths.map((path) => (
        <Thumbnail key={path} path={path} open={() => open(path, paths)} />
      ))}
    </ScrollView>
  );
}

function Thumbnail({ path, open }: { path: string; open: () => void }) {
  const files = use(SessionFiles);
  const [failed, setFailed] = useState(false);
  const faint = String(useCSSVariable("--color-faint"));
  if (!files) return null;
  return (
    <Pressable
      onPress={open}
      accessibilityRole="imagebutton"
      accessibilityLabel={baseName(path)}
      className="w-28 gap-1 active:opacity-70"
    >
      <View className="h-20 w-28 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted">
        {failed ? (
          <ImageIcon color={faint} size={20} strokeWidth={1.5} />
        ) : (
          <Image
            source={sessionMedia(files.sessionId, path, files.kernel)}
            resizeMode="cover"
            onError={() => setFailed(true)}
            className="size-full"
          />
        )}
      </View>
      <Text numberOfLines={1} className="text-faint text-[13px]">
        {baseName(path)}
      </Text>
    </Pressable>
  );
}

/**
 * Images whole on a dark screen, one after another by a swipe, each zoomed with two fingers;
 * its path below, to copy.
 */
function ImageViewer({
  sessionId,
  kernel,
  paths,
  at,
  close,
}: {
  sessionId: string;
  kernel: string;
  paths: string[];
  at: number;
  close: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(at);
  const path = paths[index] ?? paths[0]!;
  const [failed, setFailed] = useState(false);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [{ scale, x, y }, setView] = useState({ scale: 1, x: 0, y: 0 });
  const start = useRef({ x: 0, y: 0, distance: 0 });
  const show = (next: number) => {
    if (next < 0 || next >= paths.length) return;
    setIndex(next);
    setFailed(false);
    setView({ scale: 1, x: 0, y: 0 });
  };
  const zoom = (size: number, left = x, top = y) => {
    const scale = Math.max(1, Math.min(4, size));
    const limit = (delta: number, length: number) => {
      const room = (length * (scale - 1)) / 2;
      return Math.max(-room, Math.min(room, delta));
    };
    setView({ scale, x: limit(left, width), y: limit(top, height) });
  };
  const copy = () => {
    void Haptics.selectionAsync();
    void Clipboard.setStringAsync(path);
  };
  const control = (
    Icon: LucideIcon,
    label: string,
    press: () => void,
    disabled = false,
    directional = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
      className="size-10 items-center justify-center rounded-full bg-black/60 disabled:opacity-40"
    >
      <Icon color="#fff" size={19} style={directional ? mirror : undefined} />
    </Pressable>
  );
  return (
    <Modal
      visible
      animationType="fade"
      onRequestClose={close}
      statusBarTranslucent
    >
      <View
        className="flex-1 bg-black"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <View className="flex-row items-center justify-between px-3">
          {paths.length > 1 ? (
            <View className="shrink flex-row items-center">
              {control(
                ChevronLeftIcon,
                "Previous image",
                () => show(index - 1),
                index === 0,
                true,
              )}
              <Text className="shrink font-mono text-[12.5px] text-white">{`${index + 1} / ${paths.length}`}</Text>
              {control(
                ChevronRightIcon,
                "Next image",
                () => show(index + 1),
                index === paths.length - 1,
                true,
              )}
            </View>
          ) : (
            <View />
          )}
          {control(
            ZoomOutIcon,
            "Zoom out",
            () => zoom(scale - 1),
            scale === 1 || failed,
          )}
          {control(
            ZoomInIcon,
            "Zoom in",
            () => zoom(scale + 1),
            scale === 4 || failed,
          )}
          {control(XIcon, "Close", close)}
        </View>
        <View
          className="flex-1 items-center justify-center overflow-hidden"
          onLayout={({ nativeEvent: { layout } }) => setSize(layout)}
          onStartShouldSetResponder={() => true}
          onResponderGrant={({ nativeEvent }) => {
            start.current = {
              x: nativeEvent.pageX,
              y: nativeEvent.pageY,
              distance: 0,
            };
          }}
          onResponderMove={({ nativeEvent: { touches } }) => {
            const [a, b] = touches;
            if (!a) return;
            const prev = start.current;
            if (b) {
              const distance = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
              if (prev.distance) zoom((scale * distance) / prev.distance);
              start.current = { x: a.pageX, y: a.pageY, distance };
            } else if (scale > 1 && !prev.distance) {
              zoom(scale, x + a.pageX - prev.x, y + a.pageY - prev.y);
              start.current = { x: a.pageX, y: a.pageY, distance: 0 };
            }
          }}
          onResponderRelease={({ nativeEvent }) => {
            if (start.current.distance || scale > 1) return;
            const dx =
              (nativeEvent.pageX - start.current.x) * (mirror ? -1 : 1);
            if (Math.abs(dx) > 40) show(index - Math.sign(dx));
          }}
        >
          {failed ? (
            <ImageIcon color="#ffffff80" size={32} />
          ) : (
            <Image
              accessible
              accessibilityRole="image"
              key={path}
              source={sessionMedia(sessionId, path, kernel)}
              resizeMode="contain"
              accessibilityLabel={baseName(path)}
              accessibilityValue={{ text: `${Math.round(scale * 100)}%` }}
              onError={() => setFailed(true)}
              style={{
                width,
                height,
                transform: [{ translateX: x }, { translateY: y }, { scale }],
              }}
            />
          )}
        </View>
        {scale > 1 ? (
          <View className="flex-row items-center justify-center">
            {control(
              ArrowLeftIcon,
              "Pan left",
              () => zoom(scale, x + width / 3, y),
              x >= (width * (scale - 1)) / 2,
            )}
            {control(
              ArrowUpIcon,
              "Pan up",
              () => zoom(scale, x, y + height / 3),
              y >= (height * (scale - 1)) / 2,
            )}
            {control(
              ArrowDownIcon,
              "Pan down",
              () => zoom(scale, x, y - height / 3),
              y <= (-height * (scale - 1)) / 2,
            )}
            {control(
              ArrowRightIcon,
              "Pan right",
              () => zoom(scale, x - width / 3, y),
              x <= (-width * (scale - 1)) / 2,
            )}
          </View>
        ) : null}
        <Pressable
          onPress={copy}
          onLongPress={copy}
          accessibilityRole="button"
          accessibilityLabel={`Copy path · ${path}`}
          className="flex-row items-center gap-3 px-4 py-3"
        >
          <Text
            numberOfLines={2}
            ellipsizeMode="head"
            className="flex-1 font-mono text-[12.5px] text-white"
          >
            {path}
          </Text>
          <CopyIcon size={18} color="#fff" />
        </Pressable>
      </View>
    </Modal>
  );
}
/** The files on its computer that a piece of a session's text links or shows, as written. */
export function namedFiles(hrefs: string[]) {
  const all = hrefs.flatMap((href) => localPath(href) ?? []);
  return [...new Set(all)];
}
