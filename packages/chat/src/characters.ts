import { useEffect } from "react";
import { kernelUrl } from "./client";
import { runAction, useActions, useKernelList } from "./extensions";
import type { CardFile } from "./extensions";
import { listenUi } from "./extension-ui";

/** The extension that gives agents their characters: their faces across the apps. */
export const CHARACTERS = "zerolux.characters";

/** A character of the library, as Characters gives it. */
export interface Character {
  /** Its package's id. */
  id: string;
  name: string;
  description: string;
  /** Who signed its package. */
  publisher: string;
  version: string;
  license: string | null;
  /** Its face, square, standing on its lower edge. */
  preview: CardFile | null;
  /** Installed, or offered by one of the workspace's indexes. */
  installed: boolean;
  /** Once installed, what it says of itself: who drew it, what it is, how it moves. */
  author?: string;
  kind?: string;
  style?: string;
  gait?: string;
  states?: string[];
}

/** The characters installed, and the one each agent has, by the agent's id. */
export interface CharacterLibrary {
  characters: Character[];
  agents: Record<string, string>;
}

const characters = <T>(
  name: string,
  input: Record<string, unknown>,
  kernel: string,
) => runAction(CHARACTERS, name, input, kernel) as Promise<T>;

const readLibrary = (kernel: string) =>
  characters<CharacterLibrary>("library", {}, kernel);

const readOffers = (kernel: string) =>
  characters<{ characters: Character[] }>("offers", {}, kernel).then(
    (offered) => offered.characters,
  );

/** Whether the workspace's Characters is enabled with `action`, once its actions are read. */
function useCharactersAction(action: string, kernel: string, enabled: boolean) {
  const { actions } = useActions(kernel, enabled);
  return Boolean(
    actions?.some((a) => a.extension === CHARACTERS && a.name === action),
  );
}

/**
 * The characters installed and each agent's: read again when extensions change and when an
 * agent is given a character, or loses it. None while Characters is not enabled.
 */
export function useCharacters(kernel = kernelUrl(), enabled = true) {
  const listed = useCharactersAction("library", kernel, enabled);
  const { items, error, reload } = useKernelList(readLibrary, kernel, listed);
  useEffect(() => {
    if (!listed) return;
    return listenUi((notice) => {
      if (
        notice.type === "extension.event" &&
        notice.event === `${CHARACTERS}/changed`
      )
        void reload();
    });
  }, [listed, reload]);
  return { available: listed, library: items, error, reload };
}

/** The characters the workspace's indexes offer that are not installed. */
export function useCharacterOffers(kernel = kernelUrl(), enabled = true) {
  // One installed leaves the offers as extensions change, and they are read again then.
  const listed = useCharactersAction("offers", kernel, enabled);
  const { items, error, reload } = useKernelList(readOffers, kernel, listed);
  return { offers: items, error, reload };
}

/** An agent's character, installed: none when it has none, or its own is gone. */
export function characterOf(
  library: CharacterLibrary | undefined,
  actorId: string | undefined,
) {
  const id = actorId && library?.agents[actorId];
  return id ? library.characters.find((c) => c.id === id) : undefined;
}

/** Gives an agent a character, the same for everyone; one only offered is installed first. */
export const chooseCharacter = (
  actorId: string,
  character: string,
  kernel = kernelUrl(),
) => characters("choose", { actor_id: actorId, character }, kernel);

/** Takes an agent's character away: its initials show again. */
export const removeCharacter = (actorId: string, kernel = kernelUrl()) =>
  characters("remove", { actor_id: actorId }, kernel);
