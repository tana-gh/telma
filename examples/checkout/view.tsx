import { For, Show, Switch, view } from "telmajs/dom";
import { Cart, total } from "./state.ts";
import { AddPressed, CancelPressed, CheckoutPressed } from "./messages.ts";
import { checkout } from "./scenario.ts";

export const ShopView = view(({ ask, emit }) => (
  <main>
    <h2>Cart</h2>
    <ul>
      <For each={ask(Cart).items} key={(item) => item.id}>
        {(item) => (
          <li>
            <span>{item().id}</span>
            <span>${item().price}</span>
          </li>
        )}
      </For>
    </ul>
    <p>Total: ${ask(total)}</p>
    <Switch on={ask(checkout)}>
      {{
        idle: (data) => (
          <div>
            <button onClick={() => emit(AddPressed)}>Add an item</button>
            <button disabled={ask(total) === 0} onClick={() => emit(CheckoutPressed)}>
              Buy
            </button>
            <Show when={data().error}>{(error) => <p role="alert">{error()}</p>}</Show>
          </div>
        ),
        paying: () => (
          <div>
            <button onClick={() => emit(CancelPressed)}>Cancel the payment</button>
            <p role="status">Paying…</p>
          </div>
        ),
        done: (data) => <p role="status">Purchased (receipt {data().receipt})</p>,
      }}
    </Switch>
  </main>
));
