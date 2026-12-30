import { requireNativeView } from "expo";
import type { ComponentType } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

/** A file dropped on a screen, as the phone keeps it for the app now. */
export interface Dropped {
  uri: string;
  name: string;
  type: string;
}

export interface DropViewProps extends ViewProps {
  /** What it takes; nothing, and what is dragged is for whatever is under it. */
  accepts?: "images" | "files";
  /** Something it takes is over it, or no longer. */
  onOver?: (event: NativeSyntheticEvent<{ over: boolean }>) => void;
  /** It was dropped: its files are being read. */
  onTaking?: (event: NativeSyntheticEvent<object>) => void;
  /** What was dropped, and how many of it could not be read. */
  onFiles?: (
    event: NativeSyntheticEvent<{ files: Dropped[]; failed: number }>,
  ) => void;
}

/** A view that takes what is dragged onto it from anywhere on the phone. */
export const DropView: ComponentType<DropViewProps> =
  requireNativeView("ZeroluxDrop");
