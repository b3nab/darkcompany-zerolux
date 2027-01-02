import { Presence as Orb } from "../../web/src/talk-presence";
import type { ComponentProps } from "react";
/** In a browser, the one the desktop has. */
export const Presence = ({
  onPress,
  ...rest
}: Omit<ComponentProps<typeof Orb>, "onClick"> & { onPress?: () => void }) => (
  <div style={{ containerType: "inline-size", width: rest.size }}>
    <Orb {...rest} onClick={onPress} />
  </div>
);
