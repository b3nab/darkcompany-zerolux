import Svg, { Circle, Path } from "react-native-svg";
import { useCSSVariable } from "uniwind";
import { stroke, wordmark } from "@zerolux/theme/logo";

/** The wordmark: "zerolux" with the mark as its "o". */
export function Wordmark({ height }: { height: number }) {
  const [ink, dot] = useCSSVariable([
    "--color-logo-ink",
    "--color-logo-dot",
  ]).map(String);
  return (
    <Svg
      width={height * wordmark.ratio}
      height={height}
      viewBox={wordmark.viewBox}
      accessibilityLabel="ZeroLux"
    >
      <Path d={wordmark.letters} fill={ink} />
      <Path d={wordmark.ring} fill="none" stroke={ink} strokeWidth={stroke} />
      <Circle {...wordmark.dot} fill={dot} />
    </Svg>
  );
}
