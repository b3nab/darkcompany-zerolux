import { cn } from "@/lib/utils";
import * as React from "react";
import { PixelRatio, Platform, Text as RNText } from "react-native";

const base = cn(
  "font-sans text-foreground text-base",
  Platform.select({ web: "select-text" }),
);

const TextClassContext = React.createContext<string | undefined>(undefined);

/**
 * Overpass marks its middle dot as an accent, and iOS gives an accent no width: the word after
 * it sits on it. Its bullet operator is the same dot, with its width.
 */
const hasDot = (child: React.ReactNode) =>
  typeof child === "string" && child.includes("\u00b7");
const dotted = (children: React.ReactNode): React.ReactNode =>
  hasDot(children) || (Array.isArray(children) && children.some(hasDot))
    ? React.Children.map(children, (child) =>
        typeof child === "string"
          ? child.replaceAll("\u00b7", "\u2219")
          : child,
      )
    : children;

function Text({
  className,
  numberOfLines,
  ...props
}: React.ComponentProps<typeof RNText> & React.RefAttributes<typeof RNText>) {
  const textClass = React.useContext(TextClassContext);
  const classes = cn(base, textClass, className);
  // What is copied, and code, keeps its own signs.
  const drawn =
    Platform.OS === "ios" &&
    !props.selectable &&
    !classes.includes("font-mono");
  return (
    <RNText
      className={classes}
      // Read much larger, no words are cut: they take the lines they need.
      numberOfLines={
        PixelRatio.getFontScale() > 1.3 ? undefined : numberOfLines
      }
      {...props}
      {...(drawn && { children: dotted(props.children) })}
    />
  );
}

export { Text, TextClassContext };
