import { View } from "react-native";
import type { DropViewProps } from "../modules/zerolux-drop";

/** Nothing is dropped on the design's phone: what is inside, as it is. */
export function DropView({
  accepts: _accepts,
  onOver: _onOver,
  onTaking: _onTaking,
  onFiles: _onFiles,
  ...props
}: DropViewProps) {
  return <View {...props} />;
}
