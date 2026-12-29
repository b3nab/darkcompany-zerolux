const listeners = new Map<string, Set<() => void>>();
/** Hears each time a kernel's sessions change state. */
export function onShift(kernel: string, listener: () => void) {
  const all = listeners.get(kernel) ?? new Set();
  listeners.set(kernel, all.add(listener));
  return () => {
    all.delete(listener);
    if (!all.size) listeners.delete(kernel);
  };
}

/** A session's state changed, or notices may have been missed: the shift shown is read again. */
export const shiftNotice = (kernel: string) => {
  listeners.get(kernel)?.forEach((listener) => listener());
};
