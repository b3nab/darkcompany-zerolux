/** What the composer's one filled button does now. */
export type ComposerAction = "send" | "interrupt" | "write" | "transcribing";

/**
 * The composer's one filled button, always in the same corner: Send, waiting for something
 * to send while the box is empty, or Interrupt while the agent works and nothing is written.
 * While dictating, it ends the dictation and writes it in the box.
 */
export function composerAction({
  filled,
  interruptible,
  dictating,
  transcribing,
}: {
  /** Words or attachments wait in the box. */
  filled: boolean;
  /** The agent works and can be stopped from here. */
  interruptible: boolean;
  /** The microphone takes words for the box. */
  dictating?: boolean;
  transcribing: boolean;
}): ComposerAction {
  if (transcribing) return "transcribing";
  if (dictating) return "write";
  if (filled) return "send";
  return interruptible ? "interrupt" : "send";
}
