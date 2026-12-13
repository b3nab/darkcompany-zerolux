import { useState } from "react";
import { Pressable, View } from "react-native";
import {
  characterOf,
  chooseCharacter,
  errorMessage,
  removeCharacter,
  useCharacterOffers,
  useCharacters,
} from "@zerolux/chat";
import type { Actor, Character } from "@zerolux/chat";
import { CharacterFace } from "@/components/character";
import { Eyebrow } from "@/components/meter";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../src/kernel";

/**
 * An agent's character, the same for everyone: its face, and the library to give it one, or
 * another, or to take it away and show its initials again.
 */
export function AgentCharacter({ agent }: { agent: Actor }) {
  const { url } = useSession();
  const { available, library } = useCharacters(url);
  const { offers } = useCharacterOffers(url, available);
  const [open, setOpen] = useState(false);
  const [giving, setGiving] = useState<string>();
  const [error, setError] = useState("");
  if (!available) return null;
  const current = characterOf(library, agent.id);
  const all: Character[] = [
    ...(library?.characters ?? []),
    ...(offers ?? []),
  ].sort((a, b) => a.name.localeCompare(b.name));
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
    <View className="gap-3">
      <Eyebrow>Character</Eyebrow>
      <View className="flex-row items-center gap-4">
        {current?.preview ? (
          <CharacterFace preview={current.preview} size={80} />
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          {current ? (
            <>
              <Text numberOfLines={1} className="text-[15px] font-medium">
                {current.name}
              </Text>
              <Text
                numberOfLines={1}
                className="text-[13px] text-muted-foreground"
              >
                {[current.kind, current.style].filter(Boolean).join(" · ")}
              </Text>
            </>
          ) : (
            <Text className="text-[15px] text-muted-foreground">
              No character
            </Text>
          )}
        </View>
      </View>
      <View className="flex-row gap-2">
        <Button size="sm" variant="outline" onPress={() => setOpen(!open)}>
          <Text>Choose</Text>
        </Button>
        {current && (
          <Button
            size="sm"
            variant="ghost"
            disabled={giving !== undefined}
            onPress={() => void change(() => removeCharacter(agent.id, url))}
          >
            <Text className="text-destructive">Remove</Text>
          </Button>
        )}
      </View>
      {open && (
        <View
          accessibilityLabel="Characters"
          className="flex-row flex-wrap gap-2"
        >
          {all.map((character) => {
            const given = character.id === current?.id;
            return (
              <Pressable
                key={character.id}
                accessibilityRole="button"
                accessibilityLabel={character.name}
                accessibilityState={{
                  selected: given,
                  disabled: giving !== undefined,
                }}
                disabled={giving !== undefined}
                onPress={() =>
                  void change(
                    () => chooseCharacter(agent.id, character.id, url),
                    character.id,
                  )
                }
                className={cn(
                  "w-[22.5%] items-center gap-1 rounded-lg border border-transparent px-1 pt-2 pb-1.5 active:bg-accent",
                  given && "border-agent/45 bg-agent/10",
                  giving === character.id && "opacity-60",
                )}
              >
                {character.preview ? (
                  <CharacterFace preview={character.preview} size={56} />
                ) : (
                  <View className="size-14" />
                )}
                <Text numberOfLines={1} className="text-xs">
                  {character.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
