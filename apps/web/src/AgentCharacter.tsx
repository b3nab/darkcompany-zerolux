import { useState } from "react";
import {
  characterOf,
  chooseCharacter,
  errorMessage,
  removeCharacter,
  useCharacterOffers,
  useCharacters,
} from "@zerolux/chat";
import type { Actor, Character } from "@zerolux/chat";
import { cn } from "cn";
import { CharacterFace } from "@/components/character";
import { Eyebrow } from "@/components/presence";
import { Button } from "@/components/ui/button";

/** The characters of the library, installed first, then those the indexes offer. */
export function useLibrary(enabled = true) {
  const { available, library } = useCharacters(undefined, enabled);
  const { offers } = useCharacterOffers(undefined, available);
  const all: Character[] = [
    ...(library?.characters ?? []),
    ...(offers ?? []),
  ].sort((a, b) => a.name.localeCompare(b.name));
  return { available, library, all };
}

/**
 * An agent's character, the same for everyone: its face, and the library to give it one, or
 * another, or to take it away and show its initials again.
 */
export function AgentCharacter({ agent }: { agent: Actor }) {
  const { available, library, all } = useLibrary();
  const [open, setOpen] = useState(false);
  const [giving, setGiving] = useState<string>();
  const [error, setError] = useState("");
  if (!available) return null;
  const current = characterOf(library, agent.id);
  async function change(work: () => Promise<unknown>, character?: string) {
    setGiving(character ?? "");
    setError("");
    try {
      await work();
      setOpen(false);
    } catch (failed) {
      setError(errorMessage(failed));
    } finally {
      setGiving(undefined);
    }
  }
  return (
    <section
      aria-label="Character"
      className="flex flex-col gap-3 border-b px-5 py-4"
    >
      <Eyebrow>Character</Eyebrow>
      <div className="flex items-center gap-4">
        {current?.preview ? (
          <CharacterFace preview={current.preview} className="size-20" />
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {current ? (
            <>
              <span className="truncate text-sm font-medium">
                {current.name}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {[current.kind, current.style].filter(Boolean).join(" · ")}
              </span>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">No character</span>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            variant="outline"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            Choose
          </Button>
          {current && (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              disabled={giving !== undefined}
              onClick={() => void change(() => removeCharacter(agent.id))}
            >
              Remove
            </Button>
          )}
        </div>
      </div>
      {open && (
        <ul
          aria-label="Characters"
          className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2"
        >
          {all.map((character) => {
            const given = character.id === current?.id;
            return (
              <li key={character.id}>
                <button
                  type="button"
                  aria-pressed={given}
                  title={[character.description, character.license]
                    .filter(Boolean)
                    .join(" · ")}
                  disabled={giving !== undefined}
                  onClick={() =>
                    void change(
                      () => chooseCharacter(agent.id, character.id),
                      character.id,
                    )
                  }
                  className={cn(
                    "flex w-full flex-col items-center gap-1 rounded-lg border border-transparent px-1 pt-2 pb-1.5 transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60",
                    given && "border-agent/45 bg-agent/10",
                    giving === character.id && "animate-pulse",
                  )}
                >
                  {character.preview ? (
                    <CharacterFace
                      preview={character.preview}
                      className="size-16"
                    />
                  ) : (
                    <span className="size-16" />
                  )}
                  <span className="w-full truncate text-center text-xs">
                    {character.name}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
