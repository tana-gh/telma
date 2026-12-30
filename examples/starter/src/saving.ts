// Scenario: what to wait for, and which step to go to when it happens.
import { editable, run, scenario, when, type EventContext } from "telmajs";
import { saveMemo } from "./api.ts";
import { AddMemo, CancelPressed, ClearDraft, SavePressed } from "./messages.ts";
import { App, canSave, Draft, type Memo } from "./state.ts";

// The steps, and the data each one holds
type Saving = {
  writing: {};
  sending: Memo;
  failed: {};
};

const send = ($: EventContext<Saving>) =>
  $.ask(canSave) ? $.to("sending", { id: $.newId(), text: $.ask(Draft).text.trim() }) : $.stay();

export const saving = scenario<Saving>("saving", App, "writing", {
  writing: () => [editable(Draft), when(SavePressed).do(send)],

  // There is no editable(Draft), so nothing can be entered while sending
  sending: (memo) => [
    run(saveMemo, memo, {
      ok: ($) => $.send(AddMemo, memo).send(ClearDraft).to("writing"),
      fail: ($) => $.to("failed"),
      onRestore: "rerun", // If the page is reloaded while sending, send again with the same id
    }),
    when(CancelPressed).do(($) => $.to("writing")),
  ],

  failed: () => [editable(Draft), when(SavePressed).do(send)],
});
