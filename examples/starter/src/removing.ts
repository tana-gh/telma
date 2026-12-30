// Scenario: deleting memos. It has nothing to do with saving, so it is accepted at any time.
import { scenario, when } from "telmajs";
import { RemoveMemo, RemovePressed } from "./messages.ts";
import { Memos } from "./state.ts";

export const removing = scenario<{ ready: {} }>("removing", Memos, "ready", {
  ready: () => [when(RemovePressed).do(($, id) => $.sendOrSkip(RemoveMemo, id))],
});
