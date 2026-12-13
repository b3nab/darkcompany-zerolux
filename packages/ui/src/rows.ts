import type { RowAction } from "./components";

/**
 * A row's actions as an app draws them: all of them, as buttons on a computer; on a phone, the
 * first from the leading edge, the others from the trailing one, nearest first.
 */
export function rowActions(actions: RowAction[] | undefined) {
  const shown = actions ?? [];
  return { shown, leading: shown.slice(0, 1), trailing: shown.slice(1) };
}
