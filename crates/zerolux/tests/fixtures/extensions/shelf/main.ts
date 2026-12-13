import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  defineExtension,
  serve,
} from "../../../../../../packages/extension-sdk/src/index.ts";

await serve(
  defineExtension({
    actions: {
      list: {
        title: "Shelf",
        description: "The content it opens, each with what its files say",
        async run(_input, context) {
          const content = await context.content.list();
          return {
            content: await Promise.all(
              content.map(async (item) => ({
                ...item,
                says: JSON.parse(
                  await readFile(join(item.folder, "item.json"), "utf8"),
                ),
              })),
            ),
          };
        },
      },
      offers: {
        title: "Offers",
        description: "The content for it the indexes offer",
        run: (_input, context) => context.content.offers(),
      },
      install: {
        title: "Install",
        description: "Installs content an index offers",
        effects: "write",
        input: {
          type: "object",
          required: ["index", "id"],
          properties: { index: { type: "string" }, id: { type: "string" } },
        },
        run: (input: { index: string; id: string }, context) =>
          context.content.install(input.index, input.id),
      },
    },
    ui: [
      {
        space: "page",
        name: "shelf",
        title: "Shelf",
        view: { kind: "web", entry: "ui/index.html" },
      },
    ],
  }),
);
