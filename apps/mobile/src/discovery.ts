import { useEffect, useState } from "react";
import { kernelId, probeKernel } from "@zerolux/chat";
import Discovery from "../modules/zerolux-discovery";
import type { Announced } from "../modules/zerolux-discovery";

/** A kernel on this phone's network, checked: its address answers as the instance it announces. */
export interface NetworkKernel {
  id: string;
  /** The computer it runs on, as the kernel itself names it. */
  computer: string;
  /** Its address, as Connect takes it. */
  address: string;
}

/**
 * A found kernel, when the address found answers as the instance it announces. The address is
 * what is kept: it goes on answering away from this network, as through a VPN.
 */
async function verify(found: Announced): Promise<NetworkKernel | undefined> {
  if (!found.address) return undefined;
  const scheme = found.txt.scheme === "https" ? "https" : "http";
  const address = `${scheme}://${found.address}:${found.port}`;
  try {
    const health = await probeKernel(address);
    if (kernelId(health) === found.txt.id)
      return {
        id: found.txt.id,
        computer: health.computer || found.txt.name || found.service,
        address,
      };
  } catch {
    // Not there.
  }
  return undefined;
}

/**
 * The kernels on this phone's network, found as they announce themselves and kept while their
 * address answers as the same instance; and how the search goes: `denied` when the person
 * refused the local network.
 */
export function useNetworkKernels(enabled = true) {
  const [kernels, setKernels] = useState<Record<string, NetworkKernel>>({});
  const [state, setState] = useState<
    "searching" | "ready" | "denied" | "failed"
  >("searching");
  useEffect(() => {
    if (!enabled) return;
    const listening = [
      Discovery.addListener("found", (found) => {
        void verify(found).then(
          (kernel) =>
            kernel &&
            setKernels((all) => ({ ...all, [found.service]: kernel })),
        );
      }),
      Discovery.addListener("lost", ({ service }) =>
        setKernels(({ [service]: _, ...rest }) => rest),
      ),
      Discovery.addListener("state", (event) => setState(event.state)),
    ];
    Discovery.start();
    return () => {
      Discovery.stop();
      listening.forEach((subscription) => subscription.remove());
    };
  }, [enabled]);
  return { kernels: Object.values(kernels), state };
}
