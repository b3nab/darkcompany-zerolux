import { useEffect } from "react";
import { kernelUrl, request } from "./client";
import {
  rereadShown,
  sharedAnswer,
  sharedLatest,
  sharedRead,
  useSharedRead,
} from "./shared-read";

/**
 * An input sent while its session worked: ZeroLux holds it, and when the turn in progress ends
 * or is stopped, the whole queue goes, in order, as the next turn.
 */
export interface QueueItem {
  id: string;
  text: string;
  /** The kinds of the images that go with it. */
  images: { media_type: string }[];
  created_at: number;
  author_id: string;
}

const path = (sessionId: string, rest = "") =>
  `/sessions/${encodeURIComponent(sessionId)}/queue${rest}`;
const item = (itemId: string) => `/${encodeURIComponent(itemId)}`;

/** A session's queue as its kernel says it. */
interface Queue {
  /** What waits for its turn, in order. */
  waiting: QueueItem[];
  /** The inputs taken out of it that the harness is being handed, by their ids. */
  handing: string[];
  /** Why the session's harness did not take what waits, the last time it was handed it. */
  error?: string;
}

// One reader for each kernel, for its whole life: shared reads go by the reader.
const readers = new Map<string, (sessionId: string) => Promise<Queue>>();
function readerOf(kernel: string) {
  let read = readers.get(kernel);
  if (!read) {
    read = async (sessionId) => {
      const said = await request<{
        queue: QueueItem[];
        handing?: string[];
        error?: string;
      }>(kernel, path(sessionId));
      return {
        waiting: said.queue,
        handing: said.handing ?? [],
        error: said.error,
      };
    };
    readers.set(kernel, read);
  }
  return read;
}

const none: QueueItem[] = [];

/** A session's queue, in order, read again at each of its notices. */
export function useQueue(sessionId: string, kernel = kernelUrl()) {
  const read = readerOf(kernel);
  const { read: queue } = useSharedRead(read, sessionId, true);
  useEffect(() => void sharedRead(read, sessionId, true), [read, sessionId]);
  return queue?.items?.waiting ?? none;
}

/**
 * Why the session's harness did not take what waits in its queue, the last time it was
 * handed it: what waits goes again by itself, and its person may rewrite it or take it out.
 */
export function useQueueError(sessionId: string, kernel = kernelUrl()) {
  return useSharedRead(readerOf(kernel), sessionId, true).read?.items?.error;
}

/**
 * The inputs taken out of a session's queue that its harness is being handed, by their ids:
 * unknown until the queue is read. An input that left the queue is in the session's record
 * once that is read, so the queue is read again each time more of the record is (`read` is
 * where the record read ends) while anything is on its way.
 */
export function useHanding(
  sessionId: string,
  read: number | undefined,
  kernel = kernelUrl(),
) {
  const load = readerOf(kernel);
  const handing = useSharedRead(load, sessionId, true).read?.items?.handing;
  const some = !!handing?.length;
  useEffect(() => {
    if (some) void sharedRead(load, sessionId);
    // More of the record read decides; what is on its way is read then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, sessionId, read]);
  return handing;
}

/** An input the kernel just queued, in the queue every screen shows before it is read again. */
export function noteQueued(
  kernel: string,
  sessionId: string,
  queued: QueueItem,
) {
  const load = readerOf(kernel);
  const now = sharedLatest(load, sessionId);
  if (now?.waiting.some((item) => item.id === queued.id)) return;
  sharedAnswer(load, sessionId, {
    waiting: [...(now?.waiting ?? []), queued],
    handing: now?.handing ?? [],
    error: now?.error,
  });
}

/** The kernel says a session's queue changed: whoever shows it reads it again. */
export const queueNotice = (kernel: string, sessionId: string) =>
  rereadShown(readerOf(kernel), sessionId);

/** After a reconnection, every queue shown is read again. */
export const queueResync = (kernel: string) => rereadShown(readerOf(kernel));

/** A session's queue as it was last read, if it was. */
export const queueRead = (kernel: string, sessionId: string) =>
  sharedLatest(readerOf(kernel), sessionId);

/** Reads a session's queue again, as it is now. */
export const readQueue = (kernel: string, sessionId: string) =>
  sharedRead(readerOf(kernel), sessionId);

/** Changes a session's queue, then reads it again, so the change shows at once. */
async function change(
  kernel: string,
  sessionId: string,
  rest: string,
  body?: unknown,
  method?: "PUT" | "PATCH" | "DELETE",
) {
  await request(kernel, path(sessionId, rest), body, undefined, method);
  await readQueue(kernel, sessionId);
}

/** Rewrites an input waiting in a session's queue. */
export const editQueued = (
  kernel: string,
  sessionId: string,
  itemId: string,
  text: string,
) => change(kernel, sessionId, item(itemId), { text }, "PATCH");

/** Takes an input out of a session's queue. */
export const removeQueued = (
  kernel: string,
  sessionId: string,
  itemId: string,
) => change(kernel, sessionId, item(itemId), undefined, "DELETE");

/** Sends a waiting input now: into the turn in progress, or as a turn at rest. */
export const sendQueued = (kernel: string, sessionId: string, itemId: string) =>
  change(kernel, sessionId, `${item(itemId)}/send`, {});

/** Puts a session's waiting inputs in this order. */
export const reorderQueue = (
  kernel: string,
  sessionId: string,
  ids: string[],
) => change(kernel, sessionId, "/order", { ids }, "PUT");

/** Empties a session's queue. */
export const clearQueue = (kernel: string, sessionId: string) =>
  change(kernel, sessionId, "", undefined, "DELETE");
