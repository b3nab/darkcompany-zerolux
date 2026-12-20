import type { ComponentProps } from "react";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { withUniwind } from "uniwind";

const Aware = withUniwind(KeyboardAwareScrollView);

/** Room kept under the field that takes the words: its action is beside it or just under it. */
const UNDER = 72;

/**
 * The scroll of a page or a sheet that has fields. The one that takes the words is scrolled
 * into sight above the keyboard, with its action, and stays there as it grows; a tap beside
 * the keyboard is that tap, not only the keyboard's dismissal.
 */
export function FieldScroll(props: ComponentProps<typeof Aware>) {
  return (
    <Aware
      bottomOffset={UNDER}
      keyboardShouldPersistTaps="handled"
      {...props}
    />
  );
}
