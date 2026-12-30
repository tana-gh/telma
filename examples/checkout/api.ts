// Services: what the app asks of the world outside. These only wait a little instead of talking to a server.
import { service } from "telmajs";
import type { Payment } from "./types.ts";

export const pay = service("pay", async ({ key }: Payment, signal: AbortSignal) => {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  signal.throwIfAborted();
  const fail = document.querySelector<HTMLInputElement>("#fail")!;
  if (fail.checked) {
    fail.checked = false;
    throw new Error("The payment failed. Try again");
  }
  return { receipt: key.slice(0, 8) };
});
