// Talking to the server. This only waits a little instead, so replace it with real requests.
import { service } from "telmajs";
import type { Memo } from "./state.ts";

export const saveMemo = service("saveMemo", async (memo: Memo, signal: AbortSignal): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  signal.throwIfAborted();
  if (memo.text.includes("fail")) throw new Error("Could not save");
});
