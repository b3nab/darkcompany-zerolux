import { useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  Character,
  Empty,
  Item,
  List,
  ListItem,
  Page,
  Split,
  Stack,
  Text,
  useAction,
  useActionResult,
  useActors,
  useCompact,
  useEvent,
} from "@zerolux/ui";
import type { Character as Shown } from "../../characters.ts";

interface Library {
  characters: Shown[];
  agents: Record<string, string>;
}

interface Offered {
  characters: Shown[];
  errors: { index: string; error: string }[];
}

/** What a character is and where it comes from, each by its label. */
function Facts({ character }: { character: Shown }) {
  const facts: [string, string | null | undefined][] = [
    ["Kind", character.kind],
    ["Style", character.style],
    ["Moves", character.gait],
    ["Drawn by", character.author],
    ["Licence", character.license],
    ["Signed by", character.publisher],
    ["Version", character.version],
  ];
  return (
    <List>
      {facts
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <ListItem
            key={label}
            title={label}
            accessory={<Text tone="muted">{value}</Text>}
          />
        ))}
    </List>
  );
}

/**
 * The library: every character there is, installed or offered by the workspace's indexes, how
 * each looks and who has it; one opened, given to an agent or taken back. Where there is room
 * the list stands beside the one open, the first until another is chosen.
 */
export default function Characters() {
  const library = useActionResult<Library>("library");
  const offered = useActionResult<Offered>("offers");
  const choose = useAction("choose");
  const remove = useAction("remove");
  const agents = useActors().filter((actor) => actor.kind === "agent");
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState<string>();
  // On a phone the list shows alone: only one opened is chosen in it.
  const compact = useCompact();
  useEvent("changed", () => void library.reload());
  const chosen = library.data?.agents ?? {};
  const all = [
    ...(library.data?.characters ?? []),
    ...(offered.data?.characters ?? []),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const shown = all.find((character) => character.id === open) ?? all[0];
  const holders = (id: string) => agents.filter((a) => chosen[a.id] === id);
  async function change(agent: string, work: () => Promise<unknown>) {
    setBusy(agent);
    try {
      await work();
      await Promise.all([library.reload(), offered.reload()]);
    } catch {
      // Said under the agents, as the action's error.
    } finally {
      setBusy(undefined);
    }
  }
  const problems = [
    library.error || offered.error,
    ...(offered.data?.errors.map((failed) => failed.error) ?? []),
  ].filter(Boolean);
  const list =
    library.loading && !library.data ? (
      <List>
        {[0, 1, 2].map((row) => (
          <Item key={row} title="" loading />
        ))}
      </List>
    ) : (
      <Stack gap={8}>
        <List>
          {all.map((character) => (
            <Item
              key={character.id}
              title={character.name}
              description={character.description}
              leading={<Character character={character.id} size={48} />}
              selected={character.id === (compact ? open : shown?.id)}
              onPress={() => setOpen(character.id)}
              footer={
                holders(character.id).length ? (
                  <Stack direction="row" gap={6}>
                    {holders(character.id).map((agent) => (
                      <Badge key={agent.id} tone="agent">
                        {agent.name}
                      </Badge>
                    ))}
                  </Stack>
                ) : undefined
              }
            />
          ))}
        </List>
        {problems.map((problem) => (
          <Text key={problem} tone="muted" size="sm">
            {problem}
          </Text>
        ))}
      </Stack>
    );
  const detail = shown ? (
    <Page title={shown.name}>
      <Stack gap={20}>
        <Stack align="center">
          <Character character={shown.id} size={208} />
        </Stack>
        <Text tone="muted">{shown.description}</Text>
        <Facts character={shown} />
        <List title="Agents">
          {agents.map((agent) => {
            const has = chosen[agent.id] === shown.id;
            return (
              <ListItem
                key={agent.id}
                title={agent.name}
                leading={<Avatar actorId={agent.id} size="sm" />}
                accessory={
                  <Button
                    title={has ? "Remove" : "Choose"}
                    variant={has ? "ghost" : "secondary"}
                    busy={busy === agent.id}
                    disabled={busy !== undefined}
                    onPress={() =>
                      void change(agent.id, () =>
                        has
                          ? remove.run({ actor_id: agent.id })
                          : choose.run({
                              actor_id: agent.id,
                              character: shown.id,
                            }),
                      )
                    }
                  />
                }
              />
            );
          })}
        </List>
        {(choose.error || remove.error) && (
          <Text tone="danger">{choose.error || remove.error}</Text>
        )}
      </Stack>
    </Page>
  ) : (
    <Empty icon="drama">No characters</Empty>
  );
  return (
    <Split
      label="Characters"
      list={list}
      detail={detail}
      open={open !== undefined}
      onBack={() => setOpen(undefined)}
    />
  );
}
