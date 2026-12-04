import { useEffect } from "react";
import { kernelUrl, request } from "./client";
import {
  rereadShown,
  sharedAnswer,
  sharedRead,
  useSharedRead,
} from "./shared-read";

/** How the kernel's computer is reached from its networks. */
export interface HostNetwork {
  /** Reached from its networks; off, only from the computer itself. */
  access: boolean;
  /** Its interfaces with an address of a network of its own, also with the access off. */
  interfaces: { name: string; addresses: string[] }[];
  /** Its `.local` name, once the computer has one on the network. */
  name: string | null;
  port: number;
  public_origin: string | null;
  public_livekit_url: string | null;
  /** False when nobody keeps the kernel's network for it: nothing here is changed. */
  changeable: boolean;
}

/** What the computer's person changes: the access at once, the rest by restarting the kernel. */
export type NetworkChange = Partial<
  Pick<HostNetwork, "access" | "port" | "public_origin" | "public_livekit_url">
>;

const path = (hostId: string) => `/hosts/${encodeURIComponent(hostId)}/network`;

// One reader for each kernel, for its whole life: shared reads go by the reader.
const readers = new Map<string, (hostId: string) => Promise<HostNetwork>>();
function readerOf(kernel: string) {
  let read = readers.get(kernel);
  if (!read) {
    read = (hostId) => request<HostNetwork>(kernel, path(hostId));
    readers.set(kernel, read);
  }
  return read;
}

/**
 * How the kernel's computer is reached, one read for every screen that shows it, read again
 * when the kernel says it changed. Nothing for no computer, or one that is not the kernel's. A
 * change is answered as the network is after it, before the kernel applies it: every screen
 * shows the answer, since this client may then no longer reach the kernel.
 */
export function useHostNetwork(
  hostId: string | undefined,
  kernel = kernelUrl(),
) {
  const read = readerOf(kernel);
  const { read: network } = useSharedRead(read, hostId ?? "", !!hostId);
  useEffect(() => {
    if (hostId) void sharedRead(read, hostId, true);
  }, [read, hostId]);
  return {
    network: network?.items,
    error: network?.error ?? "",
    change: (change: NetworkChange) =>
      request<HostNetwork>(
        kernel,
        path(hostId!),
        change,
        undefined,
        "PUT",
      ).then((now) => {
        sharedAnswer(read, hostId!, now);
        return now;
      }),
  };
}

/** The network changed, or notices may have been missed: what is shown of it is read again. */
export const networkNotice = (kernel: string) => rereadShown(readerOf(kernel));

/**
 * The address another device reaches the kernel at: its public one, else the computer's name,
 * else its first address, which the kernel serves in plain http. None with the access off and
 * no public address.
 */
export function networkAddress(network: HostNetwork) {
  if (network.public_origin) return network.public_origin;
  const host = network.name ?? network.interfaces[0]?.addresses[0];
  if (!network.access || !host) return undefined;
  return `http://${host.includes(":") ? `[${host}]` : host}:${network.port}`;
}
