// Messages: commands that change the state, and events that say what happened.
// Views send only events. Commands are for scenarios.
import { command, event } from "telmajs";
import { Draft, Memos, type Memo } from "./state.ts";

export const ClearDraft = command("ClearDraft", Draft, (s) => {
  s.text = "";
});
export const AddMemo = command("AddMemo", Memos, (s, memo: Memo) => {
  s.items.push(memo);
});
export const RemoveMemo = command("RemoveMemo", Memos, (s, id: string) => {
  s.items = s.items.filter((memo) => memo.id !== id);
});

export const SavePressed = event("SavePressed");
export const CancelPressed = event("CancelPressed");
export const RemovePressed = event<Memo["id"]>("RemovePressed");
