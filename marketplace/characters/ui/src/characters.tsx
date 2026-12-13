import { useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  Character,
  Empty,
  Heading,
  Item,
  List,
  ListItem,
  Page,
  Stack,
  Text,
  useAction,
  useActionResult,
  useActors,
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
 * each looks and who has it; one opened, given to an agent or taken back.
 */
export default function Characters() {
  const library = useActionResult<Library>("library");
  const offered = useActionResult<Offered>("offers");
  const choose = useAction("choose");
  const remove = useAction("remove");
  const agents = useActors().filter((actor) => actor.kind === "agent");
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState<string>();
  useEvent("changed", () => void library.reload());
  const chosen = library.data?.agents ?? {};
  const all = [
    ...(library.data?.characters ?? []),
    ...(offered.data?.characters ?? []),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const shown = all.find((character) => character.id === open);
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
  const loading = library.loading && !library.data;
  return (
    <Page
      title="Characters"
      inspector={
        shown && {
          title: shown.name,
          onClose: () => setOpen(undefined),
          content: (
            <Stack gap={16}>
              <Stack align="center">
                <Character character={shown.id} size={176} />
              </Stack>
              <Stack gap={4}>
                <Heading level={2}>{shown.name}</Heading>
                <Text tone="muted">{shown.description}</Text>
              </Stack>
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
                          title={has ? "Remove" : "Give"}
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
          ),
        }
      }
    >
      {loading ? (
        <List>
          {[0, 1, 2].map((row) => (
            <Item key={row} title="" loading />
          ))}
        </List>
      ) : all.length === 0 ? (
        <Empty icon="drama">No characters</Empty>
      ) : (
        <List>
          {all.map((character) => (
            <Item
              key={character.id}
              title={character.name}
              subtitle={character.kind}
              description={character.description}
              leading={<Character character={character.id} size={56} />}
              selected={character.id === open}
              onPress={() => setOpen(character.id)}
              footer={
                <Stack direction="row" gap={6}>
                  {holders(character.id).map((agent) => (
                    <Badge key={agent.id} tone="agent">
                      {agent.name}
                    </Badge>
                  ))}
                  {!character.installed && (
                    <Badge tone="muted">Available</Badge>
                  )}
                </Stack>
              }
            />
          ))}
        </List>
      )}
      {(library.error || offered.error) && (
        <Text tone="danger">{library.error || offered.error}</Text>
      )}
      {offered.data?.errors.map((failed) => (
        <Text key={failed.index} tone="muted" size="sm">
          {failed.error}
        </Text>
      ))}
    </Page>
  );
}
