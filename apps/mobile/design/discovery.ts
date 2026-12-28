// What a phone finds on its network: this kernel, and another computer's.
type Found = (kernel: object) => void;
const heard: Record<string, Set<Found>> = {};
export default {
  addListener(name: string, tell: Found) {
    (heard[name] ??= new Set()).add(tell);
    return { remove: () => heard[name]!.delete(tell) };
  },
  start() {
    setTimeout(() => {
      heard.state?.forEach((tell) => tell({ state: "ready" }));
      heard.found?.forEach((tell) =>
        tell({
          service: "MacBook-Pro",
          txt: {
            id: "design",
            name: "MacBook-Pro",
            version: "0.0.1",
            api: "1",
            scheme: "http",
          },
          address: location.hostname,
          port: Number(location.port),
        }),
      );
    }, 700);
  },
  stop() {},
};
