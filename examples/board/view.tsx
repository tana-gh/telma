import { bind, maybe } from "telmajs";
import { For, Show, Switch, view, type Children } from "telmajs/dom";
import type { Card, ColumnId } from "./types.ts";
import { Clashes, Draft, Filter, nextOps, Notice, Pending } from "./state.ts";
import {
  ClashOpened,
  ClosePressed,
  DiscardPressed,
  Dropped,
  Hovered,
  KeepPressed,
  LiftCancelled,
  Lifted,
  NoticeClosed,
  Nudged,
  OpenPressed,
  ReloadPressed,
  RetryPressed,
  RevertPressed,
  SavePressed,
  TakeTheirsPressed,
  type Target,
} from "./messages.ts";
import { board, editing, feed, lifted, openCardColumn, saving, shownColumns, theirVersion } from "./scenario.ts";

// ==== Cards ====

const ARROWS: Record<string, "up" | "down" | "left" | "right"> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

const CardView = view<{ card: () => Card }>(({ ask, emit }, { card }) => {
  const isLifted = () => ask(lifted)?.id === card().id;
  const op = () => ask(nextOps).find((op) => op.card === card().id);
  const failed = () => {
    const current = op();
    return current && ask(maybe(saving, current.id))?.step === "failed" ? current : null;
  };
  return (
    <li data-card={card().id} class={["card", { lifted: isLifted(), unsaved: op() !== undefined }]}>
      <button
        type="button"
        class="handle"
        aria-label={`Move “${card().title}”`}
        aria-pressed={isLifted()}
        ref={(element) => {
          // Moving to another column recreates the element, so pass on the focus while the card is being moved.
          if (isLifted()) element.focus();
        }}
        onClick={() => (isLifted() ? emit(Dropped) : emit(Lifted, card().id))}
        onKeydown={(event) => {
          const direction = ARROWS[event.key];
          if (!direction || !isLifted()) return;
          event.preventDefault();
          emit(Nudged, direction);
        }}
        onBlur={(event) => {
          // If the user only switched to another window, carry on.
          if (isLifted() && document.activeElement !== event.currentTarget) emit(LiftCancelled);
        }}
      >
        ⠿
      </button>
      <button type="button" class="title" onClick={() => emit(OpenPressed, card().id)}>
        {card().title}
      </button>
      <Show when={failed()}>
        {(op) => (
          <div role="alert">
            Could not save{" "}
            <button type="button" onClick={() => emit(RetryPressed, op().id)}>
              Send again
            </button>{" "}
            <button type="button" onClick={() => emit(RevertPressed, op().id)}>
              Undo
            </button>
          </div>
        )}
      </Show>
    </li>
  );
});

// ==== Columns ====

/** The place under the pointer. null if it is outside the columns. */
function targetAt(board: Element, { clientX: x, clientY: y }: PointerEvent, id: string): Target | null {
  const column = [...board.querySelectorAll<HTMLElement>("[data-column]")].find((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return x >= left && x < right && y >= top && y < bottom;
  });
  if (!column) return null;
  const next = [...column.querySelectorAll<HTMLElement>("[data-card]")].find((element) => {
    const { top, height } = element.getBoundingClientRect();
    return element.dataset.card !== id && y < top + height / 2;
  });
  return { column: column.dataset.column as ColumnId, before: next?.dataset.card ?? null };
}

/** Moving this far after pressing counts as dragging. */
const DRAG_DISTANCE = 5;

const ColumnsView = view(({ ask, emit }) => {
  /** The pointer being pressed. It only matters during the gesture, so it isn't kept in the state. */
  let press: { id: string; x: number; y: number; dragging: boolean } | null = null;
  const announcement = () => {
    const id = ask(lifted)?.id;
    for (const { name, cards } of ask(shownColumns)) {
      const at = cards.findIndex((card) => card.id === id);
      if (at >= 0)
        return `“${cards[at]!.title}”: number ${at + 1} in ${name}. Use the arrow keys to move it, Enter to drop it, or Esc to cancel`;
    }
    return "";
  };
  return (
    <>
      <div
        class={["columns", { dragging: ask(lifted) !== null }]}
        onPointerdown={(event) => {
          const target = event.target as Element;
          const card = target.closest<HTMLElement>("[data-card]");
          // With touch, everything except the handle is used for scrolling.
          if (!card || event.button !== 0 || (event.pointerType !== "mouse" && !target.closest(".handle"))) return;
          press = { id: card.dataset.card!, x: event.clientX, y: event.clientY, dragging: false };
        }}
        onPointermove={(event) => {
          if (!press) return;
          const board = event.currentTarget;
          if (!press.dragging) {
            if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_DISTANCE) return;
            press.dragging = true;
            board.setPointerCapture(event.pointerId);
            if (ask(lifted)?.id !== press.id) {
              if (ask(lifted)) emit(LiftCancelled);
              emit(Lifted, press.id);
            }
            board.querySelector<HTMLElement>(".lifted .handle")?.focus({ preventScroll: true });
          }
          const now = ask(lifted);
          const next = now && targetAt(board, event, now.id);
          // Report only when the place changes, to keep the history small.
          if (next && (next.column !== now.to.column || next.before !== now.to.before)) emit(Hovered, next);
        }}
        onPointerup={() => {
          if (press?.dragging && ask(lifted)) emit(Dropped);
          press = null;
        }}
        onPointercancel={() => {
          if (press?.dragging && ask(lifted)) emit(LiftCancelled);
          press = null;
        }}
        onKeydown={(event) => {
          if (event.key === "Escape" && ask(lifted)) emit(LiftCancelled);
        }}
      >
        <For each={ask(shownColumns)} key={(column) => column.id}>
          {(column) => (
            <section data-column={column().id} aria-label={column().name}>
              <h2>
                {column().name} <small>{column().cards.length}</small>
              </h2>
              <ul>
                <For each={column().cards} key={(card) => card.id}>
                  {(card) => <CardView card={card} />}
                </For>
              </ul>
            </section>
          )}
        </For>
      </div>
      <p class="visually-hidden" aria-live="assertive">
        {announcement()}
      </p>
    </>
  );
});

// ==== Details ====

const Dialog = view<{ title: string; onCancel: () => void; children: Children }>((_, { title, onCancel, children }) => (
  <dialog modal aria-label={title} onCancel={onCancel}>
    {children}
  </dialog>
));

const TextView = view<{ title: string; card: () => Pick<Card, "title" | "body"> }>((_, { title, card }) => (
  <section>
    <h3>{title}</h3>
    <p>{card().title}</p>
    <p class="body">{card().body || "(no text)"}</p>
  </section>
));

const DetailView = view(({ ask, emit }) => {
  const step = () => ask(editing).step;
  return (
    <Dialog title="Card details" onCancel={() => emit(ClosePressed)}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          emit(SavePressed);
        }}
      >
        <h2>
          Card details <small>{ask(openCardColumn)}</small>
        </h2>
        <label>
          Title
          <input autofocus value={bind(Draft, "title")} />
        </label>
        <label>
          Text
          <textarea rows={5} value={bind(Draft, "body")} />
        </label>
        <Show when={step() === "editing" || step() === "confirming"}>
          <button>Save</button>{" "}
          <button type="button" onClick={() => emit(ClosePressed)}>
            Close
          </button>
        </Show>
        <Show when={ask(theirVersion)}>
          {(theirs) => (
            <div role="alert">
              <p>Someone else has rewritten this card. Which version do you want to keep?</p>
              <TextView title="Their version" card={theirs} />
              <button type="button" autofocus onClick={() => emit(KeepPressed)}>
                Keep editing mine
              </button>{" "}
              <button type="button" onClick={() => emit(TakeTheirsPressed)}>
                Use theirs
              </button>
            </div>
          )}
        </Show>
        <Show when={step() === "gone"}>
          <div role="alert">
            <p>Someone else deleted this card. Copy what you wrote if you still need it.</p>
            <button type="button" autofocus onClick={() => emit(ClosePressed)}>
              Close
            </button>
          </div>
        </Show>
      </form>
      <Show when={step() === "confirming"}>
        <Dialog title="Discard changes?" onCancel={() => emit(KeepPressed)}>
          <h2>Discard changes?</h2>
          <button type="button" autofocus onClick={() => emit(KeepPressed)}>
            Keep editing
          </button>{" "}
          <button type="button" onClick={() => emit(DiscardPressed)}>
            Discard
          </button>
        </Dialog>
      </Show>
    </Dialog>
  );
});

// ==== The whole board ====

const ReadyView = view(({ ask, emit }) => (
  <>
    <div class="toolbar">
      <label>
        Filter <input type="search" value={bind(Filter, "text")} />
      </label>
      <p role="status">
        {ask(feed).step === "waiting" ? "Connection lost. Reconnecting in 3 seconds" : ""}
        {ask(Pending).ops.length > 0 ? ` Unsaved changes: ${ask(Pending).ops.length}` : ""}
      </p>
    </div>
    <Show when={ask(Notice).text}>
      {(text) => (
        <p role="alert">
          {text()}{" "}
          <button type="button" onClick={() => emit(NoticeClosed)}>
            Close
          </button>
        </p>
      )}
    </Show>
    <Show when={ask(Clashes).items.length > 0}>
      <section role="alert" aria-label="Conflicting changes">
        Some of your text could not be saved because it conflicted with other people's changes.
        <ul>
          <For each={ask(Clashes).items} key={(clash) => clash.id}>
            {(clash) => (
              <li>
                <button type="button" onClick={() => emit(ClashOpened, clash())}>
                  Open “{clash().mine.title}” and choose
                </button>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
    <ColumnsView />
    <Switch on={ask(editing)}>
      {{
        closed: null,
        editing: () => <DetailView />,
        confirming: "editing",
        conflicted: "editing",
        gone: "editing",
      }}
    </Switch>
  </>
));

export const BoardView = view(({ ask, emit }) => (
  <main>
    <h1>Task board</h1>
    <Switch on={ask(board)}>
      {{
        loading: () => <p role="status">Loading…</p>,
        failed: () => (
          <>
            <p role="alert">Could not load</p>
            <button type="button" onClick={() => emit(ReloadPressed)}>
              Try again
            </button>
          </>
        ),
        ready: () => <ReadyView />,
      }}
    </Switch>
  </main>
));
