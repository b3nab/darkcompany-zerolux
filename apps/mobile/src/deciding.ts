import { useState } from "react";
import { errorMessage } from "@zerolux/chat";

/** One decision at a time on a screen: whether one goes on, and why the last one failed. */
export function useDeciding() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function act(operation: () => Promise<void>) {
    setBusy(true);
    try {
      await operation();
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, act };
}
