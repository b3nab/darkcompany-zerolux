import type { Invitation } from "@zerolux/chat";

/**
 * What the sign-in screen says of its kernel: its name, its address once, under the name or
 * as it, and in a line where things stand, which never says the address again.
 */
export function signInHeading({
  title,
  host,
  offline,
  loading,
  inviteError,
  joining,
  invitation,
  signup,
}: {
  title: string;
  /** The kernel's address. */
  host?: string;
  offline: boolean;
  loading: boolean;
  /** Why the invitation followed can no longer be used. */
  inviteError?: string;
  joining: boolean;
  invitation?: Invitation;
  signup: boolean;
}): { address?: string; line?: string } {
  return {
    address: host && host !== title ? host : undefined,
    line: offline
      ? "The kernel is not reachable."
      : loading
        ? "Verifying the kernel…"
        : inviteError
          ? `This invitation can no longer be used (${inviteError}). Ask for a new one.`
          : joining
            ? invitation
              ? `${invitation.invited_by} invited you to ${invitation.workspace}.`
              : "Reading the invitation…"
            : signup
              ? "Create the first account on this kernel."
              : undefined,
  };
}
