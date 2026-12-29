import { randomUUID } from "node:crypto";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

/**
 * pi writes nothing when it moves in its tree, and one opened again stands on the last entry
 * of its file. Where it stands elsewhere, an entry of ZeroLux's own under that place makes
 * its record say so: for whoever reads it, and for pi itself the next time it opens it.
 */
export function stand(
  pi: Pick<ExtensionAPI, "appendEntry">,
  manager: ExtensionContext["sessionManager"],
) {
  const last = manager.getEntries().at(-1);
  if (last && manager.getLeafId() !== last.id)
    pi.appendEntry("zerolux-leaf", {});
}

/**
 * Moves pi in its own tree. Only command contexts expose that operation, so a command is
 * sent that carries no user text or history, and what is to be done runs in it.
 */
export function inputEditor(pi: ExtensionAPI) {
  const pending = new Map<
    string,
    (ctx: ExtensionCommandContext) => Promise<void>
  >();
  const dispatch = (id: string, ctx: ExtensionCommandContext) =>
    pending.get(id)?.(ctx);
  /** How many of these moves are under way: each says itself where pi then stands. */
  let moving = 0;
  const inCommand = async (
    run: (command: ExtensionCommandContext) => Promise<void>,
  ) => {
    const id = randomUUID();
    const done = Promise.withResolvers<void>();
    const timer = setTimeout(() => {
      if (pending.delete(id))
        done.reject(new Error("pi did not take the edit command"));
    }, 4000);
    pending.set(id, async (command) => {
      pending.delete(id);
      clearTimeout(timer);
      moving++;
      try {
        await run(command);
        done.resolve();
      } catch (error) {
        done.reject(error);
      } finally {
        moving--;
      }
    });
    try {
      pi.sendUserMessage(`/zerolux-chat edit-input ${id}`, {
        expandPromptTemplates: true,
      });
      await done.promise;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  };
  /**
   * Selecting a user input in /tree goes to its parent, even for the first input: its
   * correction is then written from there.
   */
  const edit = async (
    ctx: ExtensionContext,
    entry: string,
    at: number,
    text: string,
    linked: () => boolean,
  ) => {
    const session = ctx.sessionManager.getSessionId();
    const target = ctx.sessionManager.getBranch().find((e) => e.id === entry);
    if (target?.type !== "message" || target.message.role !== "user")
      throw new Error("This input is no longer on the current branch");
    const images =
      typeof target.message.content === "string"
        ? []
        : target.message.content.filter((part) => part.type === "image");
    if (!ctx.isIdle()) {
      ctx.abort();
      while (!ctx.isIdle() && linked())
        await new Promise((done) => setTimeout(done, 25));
    }
    if (!linked()) throw new Error("The session is no longer connected");
    await inCommand(async (command) => {
      if (
        !linked() ||
        command.sessionManager.getSessionId() !== session ||
        !command.sessionManager.getBranch().some((e) => e.id === entry)
      )
        throw new Error("The session changed before the edit");
      // Navigating to the current leaf is a no-op in pi. Give a last user message a child first.
      if (command.sessionManager.getLeafId() === entry)
        pi.appendEntry("zerolux-edit-anchor", {});
      const result = await command.navigateTree(entry, { summarize: false });
      if (
        result.cancelled ||
        command.sessionManager.getLeafId() !== target.parentId
      )
        throw new Error("pi did not return to this input");
      // Its old branch stays in pi's tree. Readers of the append-only file show only the edit.
      pi.appendEntry("zerolux-input-edited", { at });
      pi.sendUserMessage(
        images.length ? [{ type: "text", text }, ...images] : text,
        { expandPromptTemplates: true },
      );
    });
  };
  /**
   * Has pi stand on `entry`, one of its tree it can stand on, by its own navigation with no
   * summary: no model is asked. Refused while it works, as pi does. Its record then says
   * where it stands.
   */
  const go = async (ctx: ExtensionContext, entry: string) => {
    if (!ctx.isIdle()) throw new Error("pi is at work: it moves once it rests");
    const session = ctx.sessionManager.getSessionId();
    await inCommand(async (command) => {
      const manager = command.sessionManager;
      if (manager.getSessionId() !== session || !manager.getEntry(entry))
        throw new Error("The session changed before pi moved");
      const from = manager.getLeafId();
      const result = await command.navigateTree(entry, { summarize: false });
      if (result.cancelled || manager.getLeafId() !== entry) {
        // Somewhere else than asked: back where it stood, and nothing is said to have moved.
        if (from && manager.getLeafId() !== from)
          await command.navigateTree(from, { summarize: false });
        throw new Error("pi did not go there");
      }
      stand(pi, manager);
    });
  };
  /** pi moved in its tree by itself, as from its own terminal: its record says where to. */
  const moved = (ctx: ExtensionContext) => {
    if (!moving) stand(pi, ctx.sessionManager);
  };
  return { edit, go, moved, dispatch };
}
