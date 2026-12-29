import { useEffect, useState } from "react";
import type { NewSession } from "./chat";
import type { Actor, Harness } from "./client";
import { kernelUrl, request } from "./client";
import { extensionsNotice } from "./extensions";
import type { Extension } from "./extensions";
import { readFolders } from "./folders";
import type { Chat } from "./useChat";

/** A name as an extension's id has it: lowercase letters, digits and dashes. */
const slug = (name: string, otherwise: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || otherwise;

/** The id of what a person makes: theirs, then its name. */
export const newExtensionId = (person: string | undefined, name: string) =>
  `${slug(person ?? "", "me")}.${slug(name, "extension")}`;

/** A folder inside another, written as the kernel's computer writes them. */
export const folderIn = (folder: string, name: string) => {
  const by = folder.includes("\\") && !folder.includes("/") ? "\\" : "/";
  return folder.endsWith(by) ? folder + name : folder + by + name;
};

/** Where new extensions go on the kernel's computer unless one says otherwise. */
export function useExtensionsFolder(kernel = kernelUrl()) {
  const [folder, setFolder] = useState<string>();
  useEffect(() => {
    let shown = true;
    readFolders(undefined, kernel).then(
      ({ home }) => shown && home && setFolder(folderIn(home, "extensions")),
      () => {},
    );
    return () => {
      shown = false;
    };
  }, [kernel]);
  return folder;
}

export interface NewExtension {
  id: string;
  name: string;
  language: "typescript" | "python";
  /** What it begins with: `page`, `home`, `session`, `message`, `tools`. */
  brings: string[];
  /** The folder it is written in; none: one of its own among the person's extensions. */
  folder?: string;
}

/** Writes a new extension that already runs, and installs it as one being worked on. */
export const createExtension = async (
  extension: NewExtension,
  kernel = kernelUrl(),
) => {
  const made = await request<{ extension: Extension }>(
    kernel,
    "/extensions/new",
    extension,
  );
  extensionsNotice();
  return made.extension;
};

/**
 * Has one made from what a person says: a session in a folder of its own, with a first draft
 * and how one is made; a harness's own, or an agent's.
 */
export async function haveExtensionMade(
  chat: Chat,
  words: string,
  who: Harness | Actor,
  kernel = kernelUrl(),
) {
  const { folder } = await request<{ folder: string }>(
    kernel,
    "/extensions/draft",
    {},
  );
  const agent = typeof who === "string" ? undefined : who;
  const { session } = await chat.createSession({
    harness: agent ? agent.harness : who,
    workspace: folder,
    ...(agent && { actor_id: agent.id }),
  } as NewSession);
  // Not taken, it waits in the session with its error, to send again.
  void chat
    .input(session.id, `Make a ZeroLux extension: ${words}`, "queue", [], 0)
    .catch(() => {});
  return session;
}

/** Where one made here can be shared. */
export interface SharePlace {
  index: string;
  /** Null for this computer's own. */
  name: string | null;
  computer: boolean;
}
export const extensionShares = (kernel = kernelUrl()) =>
  request<{ places: SharePlace[] }>(kernel, "/extensions/shares").then(
    ({ places }) => places,
  );

/** Shares an extension made here, as it is now. */
export const shareExtension = async (
  id: string,
  index: string,
  kernel = kernelUrl(),
) => {
  await request(kernel, `/extensions/${encodeURIComponent(id)}/share`, {
    index,
  });
  extensionsNotice();
};
