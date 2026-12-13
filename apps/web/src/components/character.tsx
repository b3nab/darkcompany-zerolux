import { createContext, useContext } from "react";
import { characterOf, useCharacters } from "@zerolux/chat";
import type { CardFile, CharacterLibrary } from "@zerolux/chat";
import { cn } from "cn";
import { useCardFile } from "@/card-file";

/** The workspace's characters and the one each agent has, for every face the app draws. */
export const Faces = createContext<CharacterLibrary | undefined>(undefined);

/** Reads the characters once, for the faces of all it holds. */
export function FacesProvider({
  enabled = true,
  children,
}: {
  enabled?: boolean;
  children: React.ReactNode;
}) {
  const { library } = useCharacters(undefined, enabled);
  return <Faces.Provider value={library}>{children}</Faces.Provider>;
}

/** The face of an agent that has a character: none for one without, or for a person. */
export function useFace(actorId?: string) {
  return characterOf(useContext(Faces), actorId)?.preview ?? undefined;
}

/** A character's face: its preview, read once from the kernel and drawn from memory. */
export function CharacterFace({
  preview,
  className,
  style,
}: {
  preview: CardFile;
  className?: string;
  style?: React.CSSProperties;
}) {
  const url = useCardFile(preview);
  return url ? (
    <img
      alt=""
      aria-hidden
      draggable={false}
      src={url}
      style={style}
      className={cn("object-contain select-none", className)}
    />
  ) : (
    <span aria-hidden className={className} style={style} />
  );
}
