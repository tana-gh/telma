// Views: show the state, and use events to tell what happened.
import { bind } from "telmajs";
import { For, Switch, view } from "telmajs/dom";
import { CancelPressed, RemovePressed, SavePressed } from "./messages.ts";
import { saving } from "./saving.ts";
import { canSave, Draft, Memos } from "./state.ts";

export const AppView = view(({ ask, emit }) => (
  <main>
    <h1>Memos</h1>
    <form
      onSubmit={(event) => {
        event.preventDefault();
        emit(SavePressed);
      }}
    >
      <input aria-label="Memo" autofocus value={bind(Draft, "text")} />
      <button disabled={!ask(canSave) || ask(saving).step === "sending"}>Save</button>
    </form>
    <Switch on={ask(saving)}>
      {{
        writing: null,
        sending: () => (
          <p>
            Saving…{" "}
            <button type="button" onClick={() => emit(CancelPressed)}>
              Cancel
            </button>
          </p>
        ),
        failed: () => <p role="alert">Could not save. Please try again.</p>,
      }}
    </Switch>
    <ul>
      <For each={ask(Memos).items} key={(memo) => memo.id}>
        {(memo) => (
          <li>
            <span>{memo().text}</span>
            <button type="button" onClick={() => emit(RemovePressed, memo().id)}>
              Delete
            </button>
          </li>
        )}
      </For>
    </ul>
  </main>
));
