// Services: what the app asks of the world outside. These only wait a little instead of talking to a server.
import { reveal, service, type Secret } from "telmajs";
import { SessionExpired, type Payment, type Prices } from "./types.ts";

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
const expire = () => document.querySelector<HTMLInputElement>("#expire")!;

export const pay = service("pay", async ({ key }: Payment, signal: AbortSignal) => {
  await wait(1500, signal);
  if (expire().checked) throw new SessionExpired();
  return { receipt: key.slice(0, 8) };
});

/** Checks a one-time code and logs in again. */
export const verify = service(
  "verify",
  async ({ code }: { user: string; code: Secret<string> }, signal: AbortSignal): Promise<void> => {
    await wait(800, signal);
    // Reveal the code only where it is needed.
    if (reveal(code) !== "1234") throw new Error("Wrong code");
    expire().checked = false;
  },
);

export const fetchPrices = service("fetchPrices", async (ids: string[], signal: AbortSignal): Promise<Prices> => {
  await wait(1000, signal);
  return Object.fromEntries(ids.map((id) => [id, 50 + Math.floor(Math.random() * 20) * 10]));
});
