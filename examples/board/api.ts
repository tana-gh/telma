// Services: what the app asks of the world outside. server.ts stands in for a real server.
import { service, type Out } from "telmajs";
import * as server from "./server.ts";
import type { Card, Change, Op } from "./types.ts";

/** until marks that changes up to that point are included. Get the rest with watchChanges. */
type Loaded = { cards: Card[]; until: number };
type Received = { changes: Change[]; until: number };

export const fetchBoard = service("fetchBoard", (_: void, signal: AbortSignal): Promise<Loaded> =>
  server.fetchBoard(signal),
);

/** Throws a Conflict if someone else changed the card first. */
export const saveCard = service("saveCard", (op: Op, signal: AbortSignal): Promise<Card> =>
  server.saveCard(op, signal),
);

/** Keeps handing over changes after since as they arrive. */
export const watchChanges = service("watchChanges", ({ since }: { since: number }, out: Out<Received>) =>
  server.watchChanges(since, out),
);
