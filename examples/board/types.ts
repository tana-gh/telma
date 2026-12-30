export type ColumnId = "todo" | "doing" | "done";

/** order is the position within the column. To insert between two cards, use a value halfway between theirs. */
export type Card = {
  id: string;
  title: string;
  body: string;
  column: ColumnId;
  order: number;
  /** Goes up on every save. The server uses it to detect conflicts with other people's changes. */
  version: number;
};
export type Patch = Partial<Pick<Card, "title" | "body" | "column" | "order">>;

/**
 * One of my changes that the server hasn't confirmed yet.
 * id keeps it from being applied twice when sent again. base is the whole card before the change, so that
 * what I wrote can be shown even after someone else deletes the card.
 */
export type Op = { id: string; card: string; version: number; patch: Patch; base: Card };

export type Change = Card | { id: string; deleted: true };

/** Someone else changed it first. current is the card as it is now, or null if it was deleted. */
export class Conflict extends Error {
  readonly current: Card | null;
  constructor(current: Card | null) {
    super("Someone else changed it first");
    this.current = current;
  }
}
