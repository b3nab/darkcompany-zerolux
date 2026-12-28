import { Image, Linking, Platform, View } from "react-native";
import { EnrichedMarkdownText } from "react-native-enriched-markdown";
import type { MarkdownStyle } from "react-native-enriched-markdown";
import { useCSSVariable } from "uniwind";
import { localFile, localImage } from "@zerolux/chat";
import {
  LocalImages,
  namedFiles,
  useLocalFiles,
} from "@/components/local-files";
import Mermaid from "@/components/mermaid";
import { LINE, hrefs, segments } from "../src/markdown";
import { useTheme } from "../src/theme";

const SAFE = /^(https?:|mailto:)/i;
/**
 * What `<br>` is drawn as. A line separator breaks the line where it is, in a table's cell
 * too: it is the renderer's own line break here. Android breaks a line only at a newline,
 * which a table's row cannot hold, and draws a line separator as a box: there it is a space.
 */
const BREAK = Platform.OS === "android" ? " " : LINE;

/**
 * Code colors on a light page, as the web's GitHub light theme; on a dark one the library's
 * own GitHub dark colors stay.
 */
const lightCode = {
  keyword: "#cf222e",
  string: "#0a3069",
  number: "#0550ae",
  constant: "#0550ae",
  comment: "#6e7781",
  function: "#8250df",
  type: "#953800",
  property: "#0550ae",
  tag: "#116329",
  attribute: "#0550ae",
};

/**
 * Chat text as the author wrote it: Markdown with tables, code, links and lists, and Mermaid
 * diagrams drawn. Links open as http(s) or mailto. With `picture`, an image on a line of its
 * own shows from where `picture` says, as a README's own files. In a session, the images it
 * names on the session's computer show small below it, and its links to files there open them.
 */
export function MessageBody({
  text,
  picture,
  selectable = true,
  size = "md",
}: {
  text: string;
  picture?: (src: string) => string | undefined;
  /** Its words can be selected; not when a long press opens a menu with Copy. */
  selectable?: boolean;
  /** `lg`: for reading at length, as an email's body: a size up, the lines apart. */
  size?: "md" | "lg";
}) {
  const { resolved } = useTheme();
  const files = useLocalFiles();
  const images = files
    ? namedFiles(hrefs(text)).filter((path) => localImage(path))
    : [];
  const [
    foreground,
    muted,
    link,
    card,
    border,
    accent,
    background,
    sansFont,
    monoFont,
  ] = useCSSVariable([
    "--color-foreground",
    "--color-muted-foreground",
    "--color-human-foreground",
    "--color-card",
    "--color-border",
    "--color-accent",
    "--color-background",
    "--font-sans",
    "--font-mono",
  ]);
  const color = (value: string | number | undefined, fallback: string) =>
    typeof value === "string" ? value : fallback;
  const ink = color(foreground, "#edece8");
  // The theme's fonts: one for people, one for code.
  const family = (value: string | number | undefined, fallback: string) =>
    typeof value === "string" ? value.replace(/["']/g, "") : fallback;
  const sans = family(sansFont, "Overpass");
  const words =
    size === "lg"
      ? { fontSize: 17, lineHeight: 27 }
      : { fontSize: 16, lineHeight: 22 };
  const mono = family(monoFont, "Overpass Mono");
  // Every color from the theme: the library's own are for a white page.
  const style: MarkdownStyle = {
    paragraph: {
      color: ink,
      fontFamily: sans,
      ...words,
      marginTop: 0,
      marginBottom: 6,
    },
    h1: {
      color: ink,
      fontSize: 22,
      fontFamily: sans,
      fontWeight: "600",
      marginTop: 8,
      marginBottom: 6,
    },
    h2: {
      color: ink,
      fontSize: 20,
      fontFamily: sans,
      fontWeight: "600",
      marginTop: 8,
      marginBottom: 6,
    },
    h3: {
      color: ink,
      fontSize: 18,
      fontFamily: sans,
      fontWeight: "600",
      marginTop: 6,
      marginBottom: 4,
    },
    h4: { color: ink, fontFamily: sans, fontSize: 16, fontWeight: "600" },
    h5: { color: ink, fontFamily: sans, fontSize: 16, fontWeight: "600" },
    h6: { color: ink, fontFamily: sans, fontSize: 16, fontWeight: "600" },
    blockquote: {
      color: color(muted, "#a6a9af"),
      borderColor: color(border, "#1e2126"),
      backgroundColor: "transparent",
      fontFamily: sans,
      ...words,
    },
    list: {
      color: ink,
      fontFamily: sans,
      ...words,
      bulletColor: color(muted, "#a6a9af"),
      markerColor: color(muted, "#a6a9af"),
    },
    codeBlock: {
      color: ink,
      backgroundColor: color(card, "#121417"),
      borderColor: color(border, "#1e2126"),
      fontFamily: mono,
      fontSize: 13,
      ...(resolved === "dark" ? {} : { syntaxColors: lightCode }),
    },
    code: {
      color: ink,
      fontFamily: mono,
      backgroundColor: color(accent, "#1b1e23"),
      borderColor: color(border, "#1e2126"),
    },
    underline: { color: ink },
    strikethrough: { color: color(muted, "#a6a9af") },
    thematicBreak: { color: color(border, "#1e2126") },
    math: { color: ink, backgroundColor: color(card, "#121417") },
    inlineMath: { color: ink },
    taskList: {
      checkedColor: color(link, "#ffc95c"),
      borderColor: color(muted, "#a6a9af"),
      checkmarkColor: color(background, "#0a0b0d"),
      checkedTextColor: color(muted, "#a6a9af"),
    },
    link: { color: color(link, "#ffc95c") },
    table: {
      color: ink,
      fontFamily: sans,
      fontSize: 14,
      lineHeight: 20,
      headerFontFamily: sans,
      headerTextColor: ink,
      headerBackgroundColor: color(card, "#121417"),
      rowEvenBackgroundColor: color(background, "#0a0b0d"),
      rowOddBackgroundColor: color(card, "#121417"),
      borderColor: color(border, "#1e2126"),
    },
  };
  return (
    <View>
      {segments(text, picture, BREAK).map((segment, index) =>
        segment.kind === "image" ? (
          <Image
            key={index}
            source={{ uri: segment.text }}
            accessibilityLabel={segment.alt}
            resizeMode="contain"
            className="my-2 aspect-[16/10] w-full rounded-2xl bg-muted"
          />
        ) : segment.kind === "mermaid" ? (
          <Mermaid
            key={index}
            code={segment.text}
            dark={resolved === "dark"}
            dom={{ matchContents: true }}
          />
        ) : (
          <EnrichedMarkdownText
            key={index}
            markdown={segment.text}
            flavor="github"
            markdownStyle={style}
            selectable={selectable}
            onLinkPress={({ url }) => {
              const file = files && localFile(url);
              if (file) files.open(file.path, images, file.line);
              else if (SAFE.test(url)) void Linking.openURL(url);
            }}
          />
        ),
      )}
      {files && images.length ? (
        <LocalImages paths={images} open={files.open} />
      ) : null}
      {files?.viewer}
    </View>
  );
}
