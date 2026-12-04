import { createContext, useContext } from "react";

/**
 * Told when a page is written in by other means than a field's own input, as a dictation: in a
 * tab, it is no longer passing by.
 */
export const Written = createContext<() => void>(() => {});
export const useWritten = () => useContext(Written);
