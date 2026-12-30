import type { Payment } from "../examples/checkout/types.ts";
import { flush } from "./helpers.ts";

/** A payment whose completion the test controls. */
export function fakePay() {
  const calls: {
    payment: Payment;
    signal: AbortSignal;
    ok: (receipt: string) => Promise<void>;
    fail: (error: Error) => Promise<void>;
  }[] = [];
  const pay = (payment: Payment, signal: AbortSignal) => {
    const { promise, resolve, reject } = Promise.withResolvers<{ receipt: string }>();
    calls.push({
      payment,
      signal,
      ok: (receipt) => (resolve({ receipt }), flush()),
      fail: (error) => (reject(error), flush()),
    });
    return promise;
  };
  return { pay, calls };
}
