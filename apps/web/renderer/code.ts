// Highlighting for every language Shiki knows, in one file with no imports of its own: see
// `load` in src/components/message-text.tsx.
import { code } from "@streamdown/code";

export { code };

// Started as a worker, it colours code for the page that started it, off that page's
// thread: a block at a time, each answered under the number it was asked with. Loaded as a
// module it only gives `code`, for a page whose worker did not start.
type Asked = { id: number; options: Parameters<typeof code.highlight>[0] };
const scope = globalThis as unknown as {
  WorkerGlobalScope?: unknown;
  document?: unknown;
  postMessage(message: unknown): void;
  onmessage: ((event: { data: Asked }) => void) | null;
};
if (typeof scope.WorkerGlobalScope !== "undefined" && !scope.document) {
  scope.onmessage = ({ data: { id, options } }) => {
    let answered = false;
    const answer = (result: unknown) => {
      if (answered) return;
      answered = true;
      scope.postMessage({ id, result });
    };
    try {
      const now = code.highlight(options, answer);
      if (now) answer(now);
    } catch {
      // Left as it is written: the page goes on to the next block.
      answer(undefined);
    }
  };
  scope.postMessage({ ready: true });
}
