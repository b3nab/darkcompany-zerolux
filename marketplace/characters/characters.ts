/**
 * The library: the characters installed, each as its `character.json` says, and those the
 * workspace's indexes offer; and which one each agent has.
 */
import type { Content, ContentOffer } from "./zerolux.ts";

/** A file of a package's card, on the kernel, as its digest says. */
export interface CardFile {
  name: string;
  sha256: string;
  size: number;
  kind: string;
  /** On the kernel, `/api/extensions/assets/<sha256>`. */
  url: string;
}

/** What a character says of itself, in its `character.json`. */
export interface Described {
  format: 1;
  /** Its code, beside it, which registers it. */
  entry: string;
  /** Who drew it, when it says so. */
  author?: string;
  /** What it is, in a word or two. */
  kind: string;
  /** How it is drawn. */
  style: string;
  /** How it moves: `walk`, `hop`, `float`, `roll`, `slither` or `fly`. */
  gait: string;
  /** The states it draws. */
  states: string[];
}

/** A character of the library. */
export interface Character {
  /** Its package's id. */
  id: string;
  name: string;
  description: string;
  /** Who signed its package. */
  publisher: string;
  version: string;
  license: string | null;
  /** Its face, square, on the kernel. */
  preview: CardFile | null;
  /** Installed, or offered by an index: what its files say is known once installed. */
  installed: boolean;
  author?: string;
  kind?: string;
  style?: string;
  gait?: string;
  states?: string[];
  /** For one offered, the index that offers it. */
  index?: string;
}

/** Where each agent's character is kept, by the agent's id. */
export const AGENT = "agent/";

const said = (value: unknown, what: string) => {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`A character.json says its ${what}`);
  return value;
};

/** What a `character.json` says, once it says what a character is; else why not. */
export function described(text: string): Described {
  const json = JSON.parse(text) as Record<string, unknown>;
  if (json.format !== 1) throw new Error("A character.json is of format 1");
  const states = json.states;
  if (
    !Array.isArray(states) ||
    !states.every((state) => typeof state === "string")
  )
    throw new Error("A character.json lists the states it draws");
  return {
    format: 1,
    entry: said(json.entry, "entry"),
    ...(json.author !== undefined && { author: said(json.author, "author") }),
    kind: said(json.kind, "kind"),
    style: said(json.style, "style"),
    gait: said(json.gait, "gait"),
    states,
  };
}

const byName = (a: Character, b: Character) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The characters installed, with what their files say, by name. */
export const installedCharacters = (
  installed: (Content & { described: Described })[],
): Character[] =>
  installed
    .map(({ described: is, ...content }) => ({
      id: content.id,
      name: content.name,
      description: content.description,
      publisher: content.publisher,
      version: content.version,
      license: content.license,
      preview: (content.card?.icon as CardFile | undefined) ?? null,
      installed: true,
      author: is.author,
      kind: is.kind,
      style: is.style,
      gait: is.gait,
      states: is.states,
    }))
    .sort(byName);

/** The characters the indexes offer that are not installed, each once, by name. */
export function offeredCharacters(offers: ContentOffer[]): Character[] {
  const seen = new Set<string>();
  return offers
    .filter(
      (offer) =>
        offer.installed === null && !seen.has(offer.id) && seen.add(offer.id),
    )
    .map((offer) => ({
      id: offer.id,
      name: offer.name,
      description: offer.description,
      publisher: offer.publisher,
      version: offer.version,
      license: (offer.card?.license as string | null | undefined) ?? null,
      preview: (offer.card?.icon as CardFile | undefined) ?? null,
      installed: false,
      index: offer.index,
    }))
    .sort(byName);
}
