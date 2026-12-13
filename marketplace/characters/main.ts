import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { defineExtension, serve, type Context } from "./zerolux.ts";
import {
  AGENT,
  described,
  installedCharacters,
  offeredCharacters,
} from "./characters.ts";

/** The characters installed: a package whose `character.json` cannot be read is left out. */
async function installed(context: Context) {
  const read = await Promise.all(
    (await context.content.list()).map(async (content) => {
      try {
        const text = await readFile(
          join(content.folder, "character.json"),
          "utf8",
        );
        return { ...content, described: described(text) };
      } catch (error) {
        context.log(`${content.id} is left out: ${error}`);
        return undefined;
      }
    }),
  );
  return installedCharacters(read.filter((one) => one !== undefined));
}

/** Each agent's character, by the agent's id. */
async function agents(context: Context) {
  const chosen: Record<string, string> = {};
  for (const key of await context.values.list(AGENT)) {
    const character = await context.values.get<string>(key);
    if (character) chosen[key.slice(AGENT.length)] = character;
  }
  return chosen;
}

/** Characters, as the kernel runs it: its library, and the choice of each agent's character. */
export const characters = defineExtension({
  events: {
    changed: {
      description: "An agent was given a character, or lost its own",
    },
  },
  actions: {
    library: {
      title: "Library",
      description: "The characters installed, and the one each agent has",
      run: async (_input, context) => ({
        characters: await installed(context),
        agents: await agents(context),
      }),
    },
    offers: {
      title: "Offered characters",
      description:
        "The characters the workspace's indexes offer that are not installed",
      run: async (_input, context) => {
        const { offers, errors } = await context.content.offers();
        return { characters: offeredCharacters(offers), errors };
      },
    },
    choose: {
      title: "Give a character",
      description:
        "Gives an agent a character, the same for everyone; one offered is installed first",
      effects: "write",
      seconds: 600,
      input: {
        type: "object",
        required: ["actor_id", "character"],
        properties: {
          actor_id: { type: "string" },
          character: { type: "string", description: "Its package's id" },
        },
      },
      async run(input: { actor_id: string; character: string }, context) {
        const { actors } = await context.workspace();
        if (!actors.some((a) => a.id === input.actor_id && a.kind === "agent"))
          throw new Error("No such agent");
        if (!(await installed(context)).some((c) => c.id === input.character)) {
          const { offers } = await context.content.offers();
          const offer = offeredCharacters(offers).find(
            (c) => c.id === input.character,
          );
          if (!offer) throw new Error("No such character");
          await context.content.install(offer.index!, offer.id);
        }
        const given = { actor_id: input.actor_id, character: input.character };
        await context.values.set(`${AGENT}${given.actor_id}`, given.character);
        await context.publish("changed", given);
        return given;
      },
    },
    remove: {
      title: "Remove the character",
      description: "The agent is shown by its initials again",
      effects: "write",
      input: {
        type: "object",
        required: ["actor_id"],
        properties: { actor_id: { type: "string" } },
      },
      async run(input: { actor_id: string }, context) {
        const taken = { actor_id: input.actor_id, character: null };
        await context.values.delete(`${AGENT}${taken.actor_id}`);
        await context.publish("changed", taken);
        return taken;
      },
    },
  },
  ui: [
    {
      space: "page",
      name: "characters",
      title: "Characters",
      icon: "drama",
      view: { kind: "native", entry: "ui/native/characters.js" },
    },
  ],
});

if (import.meta.main) await serve(characters);
