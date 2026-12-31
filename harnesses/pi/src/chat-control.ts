import {
  LocalControl,
  type HarnessState,
  type NativeSettingsSnapshot,
} from "@zerolux/bridge";

/** How the owner's input reaches a working session: into its turn, after it, or instead. */
export type InputMode = "steer" | "queue" | "interrupt";
/** An image the owner sent with their input, saved by ZeroLux on this host. */
export interface InputImage {
  path: string;
  media_type: string;
}
/** A command or skill, and what the owner types to use it. */
export interface SessionCommand {
  name: string;
  description: string;
  argument_hint: string | null;
  invoke: string;
}
export interface LiveDescription {
  native_session_id: string;
  workspace: string;
  title: string;
  busy: boolean;
  paired: boolean;
  /** Its person turned ZeroLux off in this pi: a kernel does not link it again by itself. */
  off?: boolean;
  /** This pi accepts a link per workspace; a kernel may hire it while another holds a link. */
  multi_workspace?: boolean;
  /** The ZeroLux sessions whose links this pi holds now: a kernel relinks only a lost one. */
  links?: string[];
}
export interface PairRequest {
  base_url: string;
  token: string;
  executable: string;
  native_session_id: string;
  workspace: string;
  /** The ZeroLux workspace the kernel serves; a relink must come from the same one. */
  workspace_id?: string;
}
export interface TakeoverRequest {
  session_id: string;
  workspace_id: string;
  session_file: string;
  check?: boolean;
  /** Its session is still: it ends to go on when something needs it, and not before. */
  rest?: boolean;
}
export interface ControlHost {
  describe(): LiveDescription;
  /** Every pi session on this machine, from the pi SDK: what ZeroLux may offer to hire. */
  sessions(): Promise<unknown[]>;
  pair(request: PairRequest): Promise<string>;
  stop(linkId: string, runnerStops?: boolean): Promise<number | void>;
  update?(linkId: string, revision: string): Promise<{ pending: boolean }>;
  settings?(
    linkId: string | undefined,
    values: unknown,
    check: boolean,
  ): Promise<NativeSettingsSnapshot>;
  takeover?(request: TakeoverRequest): Promise<{ accepted: boolean }>;
  /** A pi under a host ends at rest, for its session to go on under another host. */
  restart?(
    request: TakeoverRequest,
  ): Promise<{ accepted: boolean; by?: string }>;
  /** Stops the native turn in progress, whoever started it, for the owner of a link. */
  interrupt?(linkId: string): Promise<{ interrupted: boolean }>;
  /**
   * The owner's own input for a link's session: native user input, not a chat message, under
   * the ids ZeroLux keeps it by (several when it is several inputs joined). `held` says pi
   * took it into its own queue, for a later step of its turn: it is in the session's
   * record only once pi reads it, and the record then says which inputs it was.
   */
  input?(
    linkId: string,
    text: string,
    mode: InputMode,
    images: InputImage[],
    ids?: string[],
  ): Promise<{ held: boolean }>;
  /** The commands and skills pi offers, as the owner types them. */
  commands?(linkId: string): Promise<SessionCommand[]>;
  editInput?(
    linkId: string,
    entry: string,
    at: number,
    text: string,
  ): Promise<void>;
  /** Starts pi's own compaction of a link's session; the session records how it went. */
  compact?(linkId: string, instructions?: string): Promise<void>;
  /** Has pi read its extensions, skills, prompts and context files again, once it is idle. */
  reload?(linkId: string): Promise<void>;
  /** What the session holds besides its words, and one change to it. */
  harness?(linkId: string, change?: unknown): Promise<HarnessState>;
  /** A command its person runs themselves in its folder: started. */
  shell?(linkId: string, command: string): Promise<void>;
  /** The session as a page of pi's own making: its text. */
  page?(linkId: string): Promise<string>;
  /** Its host heard a command of its person's print this, or end. */
  shellSaid?(id: string, text: string, ended: boolean): void;
  /**
   * Whose work the running turn is, across every link of this pi: the delivery of the one
   * chat feeding it and that link's ID, or no delivery. Asked by a host that routes pi's
   * questions, at the moment pi asks one.
   */
  turn?(): { delivery: string | null; link_id?: string; fingerprint?: string };
}

/** pi's local control: the kernel lists its sessions, pairs a link, and stops it. */
export class ChatControl extends LocalControl {
  constructor(registry: string, host: ControlHost) {
    super(
      registry,
      {
        describe: () => ({ ...host.describe() }),
        async handle(method, request) {
          if (method === "sessions") return { sessions: await host.sessions() };
          if (method === "settings" && host.settings) {
            if (
              (request.link_id !== undefined &&
                typeof request.link_id !== "string") ||
              (request.check !== undefined &&
                typeof request.check !== "boolean")
            )
              throw new Error("Invalid settings request");
            return {
              settings: await host.settings(
                request.link_id as string | undefined,
                request.values,
                request.check === true,
              ),
            };
          }
          if (method === "update" && host.update) {
            if (
              typeof request.link_id !== "string" ||
              !request.link_id ||
              typeof request.revision !== "string" ||
              !/^[a-f0-9]{64}$/.test(request.revision)
            )
              throw new Error("Invalid integration update request");
            return host.update(request.link_id, request.revision);
          }
          if (method === "turn")
            return { ...(host.turn?.() ?? { delivery: null }) };
          if (method === "input" && host.input) {
            if (
              typeof request.link_id !== "string" ||
              !request.link_id ||
              typeof request.text !== "string" ||
              !["steer", "queue", "interrupt", undefined].includes(
                request.mode as string | undefined,
              ) ||
              (request.images !== undefined &&
                (!Array.isArray(request.images) ||
                  request.images.some(
                    (image: InputImage) =>
                      typeof image?.path !== "string" ||
                      typeof image.media_type !== "string",
                  )))
            )
              throw new Error("Invalid input request");
            const images = (request.images ?? []) as InputImage[];
            if (!request.text.trim() && !images.length)
              throw new Error("Invalid input request");
            const ids = request.ids;
            if (
              ids !== undefined &&
              !(
                Array.isArray(ids) &&
                ids.every((id) => typeof id === "string" && id)
              )
            )
              throw new Error("Invalid input request");
            const taken = await host.input(
              request.link_id,
              request.text,
              (request.mode as InputMode | undefined) ?? "steer",
              images,
              ids as string[] | undefined,
            );
            // Said either way: an integration that says it also notes in the session's
            // record the inputs pi reads.
            return { held: taken.held };
          }
          if (method === "edit_input" && host.editInput) {
            const { link_id, entry, at, text } = request;
            if (
              typeof link_id !== "string" ||
              typeof entry !== "string" ||
              typeof at !== "number" ||
              !Number.isSafeInteger(at) ||
              at < 0 ||
              typeof text !== "string" ||
              !text.trim()
            )
              throw new Error("Invalid input edit");
            await host.editInput(link_id, entry, at, text);
            return {};
          }
          if (method === "commands" && host.commands) {
            if (typeof request.link_id !== "string" || !request.link_id)
              throw new Error("Invalid commands request");
            return { commands: await host.commands(request.link_id) };
          }
          if (method === "reload" && host.reload) {
            if (typeof request.link_id !== "string" || !request.link_id)
              throw new Error("Invalid reload request");
            await host.reload(request.link_id);
            return {};
          }
          if (method === "compact" && host.compact) {
            if (
              typeof request.link_id !== "string" ||
              !request.link_id ||
              (request.instructions != null &&
                typeof request.instructions !== "string")
            )
              throw new Error("Invalid compact request");
            await host.compact(
              request.link_id,
              (request.instructions as string | null) ?? undefined,
            );
            return {};
          }
          if (
            (method === "harness" || method === "harness_change") &&
            host.harness
          ) {
            if (typeof request.link_id !== "string" || !request.link_id)
              throw new Error("Invalid harness request");
            if (method === "harness_change" && request.change === undefined)
              throw new Error("Invalid harness change");
            return {
              harness: await host.harness(
                request.link_id,
                method === "harness" ? undefined : request.change,
              ),
            };
          }
          if (method === "harness_page" && host.page) {
            if (typeof request.link_id !== "string" || !request.link_id)
              throw new Error("Invalid page request");
            return { page: await host.page(request.link_id) };
          }
          if (method === "shell_said" && host.shellSaid) {
            if (
              typeof request.id !== "string" ||
              !request.id ||
              typeof request.text !== "string"
            )
              throw new Error("Invalid command report");
            host.shellSaid(request.id, request.text, request.ended === true);
            return {};
          }
          if (method === "shell" && host.shell) {
            if (
              typeof request.link_id !== "string" ||
              !request.link_id ||
              typeof request.command !== "string" ||
              !request.command.trim()
            )
              throw new Error("Invalid command request");
            await host.shell(request.link_id, request.command);
            return {};
          }
          if (method === "interrupt" && host.interrupt) {
            if (typeof request.link_id !== "string" || !request.link_id)
              throw new Error("Invalid interrupt request");
            return host.interrupt(request.link_id);
          }
          if (method === "stop" && typeof request.link_id === "string") {
            const remaining = await host.stop(
              request.link_id,
              request.runner_stops === true,
            );
            return typeof remaining === "number" ? { remaining } : {};
          }
          const handover =
            method === "takeover"
              ? host.takeover
              : method === "restart"
                ? host.restart
                : undefined;
          if (handover) {
            if (
              ["session_id", "workspace_id", "session_file"].some(
                (key) => typeof request[key] !== "string" || !request[key],
              ) ||
              [request.check, request.rest].some(
                (said) => said !== undefined && typeof said !== "boolean",
              )
            )
              throw new Error(`Incomplete ${method} request`);
            return handover(request as unknown as TakeoverRequest);
          }
          if (method !== "pair") throw new Error("Unknown control operation");
          const fields = [
            "base_url",
            "token",
            "executable",
            "native_session_id",
            "workspace",
          ] as const;
          if (
            fields.some(
              (key) => typeof request[key] !== "string" || !request[key],
            )
          )
            throw new Error("Incomplete pairing request");
          return {
            link_id: await host.pair(request as unknown as PairRequest),
          };
        },
      },
      "pi",
    );
  }
}
