export type { Item, Payment } from "../checkout/types.ts";

/** Thrown by pay if the login expired during the payment. */
export class SessionExpired extends Error {}

export type Prices = Record<string, number>;
