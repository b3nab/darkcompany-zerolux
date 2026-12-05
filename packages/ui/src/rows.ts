import type { RowAction } from "./components";

/** How many of a row's actions show at once. */
export const ROW_ACTIONS = 4;

/**
 * A row's actions as an app draws them: the first four, as buttons on a computer; on a phone,
 * the first from the leading edge, the others from the trailing one, nearest first.
 */
export function rowActions(actions: RowAction[] | undefined) {
  const shown = (actions ?? []).slice(0, ROW_ACTIONS);
  return { shown, leading: shown.slice(0, 1), trailing: shown.slice(1) };
}
