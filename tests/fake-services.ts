import { fetchPrices, pay, verify } from "../examples/reauth/api.ts";
import type { Payment, Prices } from "../examples/reauth/types.ts";
import { replace, reveal, type Secret } from "../src/index.ts";
import { controlled } from "./helpers.ts";

/** The services of the re-login example, whose completion the test controls. */
export function fakeServices() {
  const payments = controlled<Payment, { receipt: string }>();
  const logins = controlled<{ user: string; code: string }, void>();
  const prices = controlled<string[], Prices>();
  const services = [
    replace(pay, payments.task),
    // Record the code in the clear, so that tests can check it.
    replace(verify, ({ user, code }: { user: string; code: Secret<string> }, signal: AbortSignal) =>
      logins.task({ user, code: reveal(code) }, signal),
    ),
    replace(fetchPrices, prices.task),
  ];
  return { services, pay: payments.calls, verify: logins.calls, fetchPrices: prices.calls };
}
