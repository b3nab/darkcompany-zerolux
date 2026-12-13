import { createContext, useContext } from "react";
import { Image } from "react-native";
import { cardFileUrl, characterOf, useCharacters } from "@zerolux/chat";
import type { CardFile, CharacterLibrary } from "@zerolux/chat";

/** The workspace's characters and the one each agent has, for every face the app draws. */
export const Faces = createContext<CharacterLibrary | undefined>(undefined);

/** Reads the kernel's characters once, for the faces of all it holds. */
export function FacesProvider({
  url,
  enabled,
  children,
}: {
  url: string;
  enabled: boolean;
  children: React.ReactNode;
}) {
  const { library } = useCharacters(url, enabled);
  return <Faces value={library}>{children}</Faces>;
}

/** The face of an agent that has a character: none for one without, or for a person. */
export function useFace(actorId?: string) {
  return characterOf(useContext(Faces), actorId)?.preview ?? undefined;
}

/** A character's face: its preview, on the kernel, as its digest says. */
export function CharacterFace({
  preview,
  size,
  className,
}: {
  preview: CardFile;
  /** Its side in points; else as its class says. */
  size?: number;
  className?: string;
}) {
  return (
    <Image
      source={{ uri: cardFileUrl(preview) }}
      resizeMode="contain"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={size === undefined ? undefined : { width: size, height: size }}
      className={className}
    />
  );
}
