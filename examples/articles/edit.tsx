// The page that edits an article.
import { bind } from "telmajs";
import { Show, Switch, view, type Children } from "telmajs/dom";
import { DiscardPressed, KeepPressed, SavePressed } from "./messages.ts";
import { routes } from "./routes.ts";
import { editing } from "./scenario.ts";
import type { Article } from "./types.ts";
import { Draft } from "./state.ts";
import { NotFoundView } from "./view.tsx";

/** A dialog that blocks everything else. Handle the Esc key with onCancel. */
const Dialog = view<{ title: string; onCancel: () => void; children: Children }>((_, { title, onCancel, children }) => (
  <dialog modal aria-label={title} onCancel={onCancel}>
    <h2>{title}</h2>
    {children}
  </dialog>
));

const ConfirmView = view(({ emit }) => (
  <Dialog title="Discard changes?" onCancel={() => emit(KeepPressed)}>
    <p>You have unsaved changes.</p>
    <button type="button" autofocus onClick={() => emit(KeepPressed)}>
      Keep editing
    </button>
    <button type="button" onClick={() => emit(DiscardPressed)}>
      Discard
    </button>
  </Dialog>
));

type FormProps = {
  data: () => { original: Article; error?: string };
};

const FormView = view<FormProps>(({ ask, emit }, { data }) => {
  const saving = () => ["saving", "leaving"].includes(ask(editing).step);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        emit(SavePressed);
      }}
    >
      <p>
        <a href={routes.url("list")}>Back to list</a>
      </p>
      <h1>Editing “{data().original.title}”</h1>
      <label>
        Title
        <input autofocus value={bind(Draft, "title")} />
      </label>
      <label>
        Body
        <textarea rows={5} value={bind(Draft, "body")} />
      </label>
      <button aria-disabled={saving()}>{saving() ? "Saving…" : "Save"}</button>
      <Show when={data().error}>{(error) => <p role="alert">{error()}</p>}</Show>
      <Show when={ask(editing).step === "confirming"}>
        <ConfirmView />
      </Show>
    </form>
  );
});

export default view(({ ask }) => (
  <Switch on={ask(editing)}>
    {{
      opening: null,
      missing: (data) => <NotFoundView>Article {data().id} was not found</NotFoundView>,
      editing: (data) => <FormView data={data} />,
      confirming: "editing",
      saving: "editing",
      leaving: "editing",
      left: null,
    }}
  </Switch>
));
