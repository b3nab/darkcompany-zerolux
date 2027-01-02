import type { ReactNode } from "react";
import type { Talk, Talks } from "@zerolux/chat";
import type { TalkFigure } from "@/src/talk-look";

/** Something its session did while one talked: where it is in the conversation. */
export interface TalkStop {
  key: string;
  at: number;
  label: string;
  go?: () => void;
}
export interface FigureProps {
  kind: Exclude<TalkFigure, "orb">;
  place: "dock" | "stage";
  narrow?: boolean;
  tall?: number;
  talk: Talk;
  talks: Talks;
  working: boolean;
  doing?: string;
  stops?: TalkStop[];
  name: string;
  help?: ReactNode;
  aside?: ReactNode;
}
/** Proposals, drawn for now in the design's browser alone. */
export const Figure = (_: FigureProps): ReactNode => null;
