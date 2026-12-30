// State: the values the app holds.
import { query, store } from "telmajs";

export type Memo = { id: string; text: string };

export const Draft = store("draft", { state: { text: "" } });
export const Memos = store("memos", { state: { items: [] as Memo[] } });
export const App = store("app", { children: [Draft, Memos] });

export const canSave = query(Draft, (s) => s.text.trim() !== "");
