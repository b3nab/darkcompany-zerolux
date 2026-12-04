/**
 * What the phone keeps once a kernel is at another address: the kernel, its workspaces with
 * their bases there, and the open one, all moved; a kernel kept at that address before gives
 * way to it.
 */
export function movedTo<
  K extends { kernel: string },
  W extends { kernel: string; base: string },
  C extends { kernel: string },
>(
  kept: { kernels: K[]; workspaces: W[]; current: C | null },
  from: string,
  to: string,
) {
  return {
    kernels: kept.kernels
      .filter((k) => k.kernel !== to)
      .map((k) => (k.kernel === from ? { ...k, kernel: to } : k)),
    workspaces: kept.workspaces
      .filter((w) => w.kernel !== to)
      .map((w) =>
        w.kernel === from
          ? { ...w, kernel: to, base: to + w.base.slice(from.length) }
          : w,
      ),
    current:
      kept.current?.kernel === from
        ? { ...kept.current, kernel: to }
        : kept.current,
  };
}
