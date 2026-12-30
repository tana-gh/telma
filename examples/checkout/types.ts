export type Item = { id: string; price: number };
/** key keeps the server from charging twice if a payment is sent again. */
export type Payment = { amount: number; key: string };
