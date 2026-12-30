// Messages: commands that change the state, and events that say what happened.
import { command, event } from "telmajs";
import { Saved, Pending, type Clash, Clashes, Notice } from "./state.ts";
import type { Card, Change, ColumnId, Op } from "./types.ts";

export const Load = command("Load", Saved, (s, { cards, until }: { cards: Card[]; until: number }) => {
  s.cards = Object.fromEntries(cards.map((card) => [card.id, card]));
  s.until = until;
});
export const Merge = command("Merge", Saved, (s, changes: Change[]) => {
  for (const change of changes) {
    if ("deleted" in change) delete s.cards[change.id];
    // My own changes arrive too, so use a card only if it is newer than the one we have.
    else if (change.version > (s.cards[change.id]?.version ?? 0)) s.cards[change.id] = change;
  }
});
export const Advance = command("Advance", Saved, (s, until: number) => {
  s.until = until;
});
export const Enqueue = command("Enqueue", Pending, (s, op: Op) => {
  s.ops.push(op);
});
/** Removes a change that was saved. Later changes to the same card are now based on the new version. */
export const Confirm = command("Confirm", Pending, (s, { op, version }: { op: Op; version: number }) => {
  s.ops = s.ops.filter(({ id }) => id !== op.id);
  for (const later of s.ops) if (later.card === op.card) later.version = version;
});
/** Gives up on a change. */
export const Revert = command("Revert", Pending, (s, op: Op) => {
  s.ops = s.ops.filter(({ id }) => id !== op.id);
});
/** It doesn't overlap with the other person's change, so put it on top of that and send it again. */
export const Rebase = command("Rebase", Pending, (s, { op, version }: { op: Op; version: number }) => {
  for (const each of s.ops) if (each.id === op.id) each.version = version;
});
export const AddClash = command("AddClash", Clashes, (s, clash: Clash) => {
  s.items.push(clash);
});
export const RemoveClash = command("RemoveClash", Clashes, (s, id: string) => {
  s.items = s.items.filter((clash) => clash.id !== id);
});
export const Notify = command("Notify", Notice, (s, text: string | null) => {
  s.text = text;
});

export const NoticeClosed = event("NoticeClosed");

export const ReloadPressed = event("ReloadPressed");
/** Sends a failed change again, or undoes it. The value is the id of the change. */
export const RetryPressed = event<string>("RetryPressed");
export const RevertPressed = event<string>("RevertPressed");

/** Placed right before before. null means the end of the column. */
export type Target = { column: ColumnId; before: string | null };
export const Lifted = event<string>("Lifted");
export const Hovered = event<Target>("Hovered");
export const Nudged = event<"up" | "down" | "left" | "right">("Nudged");
export const Dropped = event("Dropped");
export const LiftCancelled = event("LiftCancelled");

export const OpenPressed = event<string>("OpenPressed");
/** Opens text that conflicted, to choose which version to keep. */
export const ClashOpened = event<Clash>("ClashOpened");
export const ClosePressed = event("ClosePressed");
export const SavePressed = event("SavePressed");
export const DiscardPressed = event("DiscardPressed");
export const KeepPressed = event("KeepPressed");
export const TakeTheirsPressed = event("TakeTheirsPressed");
