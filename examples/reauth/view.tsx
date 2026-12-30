import { For, Show, Switch, view } from "telmajs/dom";
import { maybe, secret } from "telmajs";
import type { Item } from "./types.ts";
import { Cart, LoginForm, total } from "./state.ts";
import {
  AddPressed,
  CheckoutPressed,
  CodeTyped,
  CouponPressed,
  LoginCancelled,
  LoginSubmitted,
  RefreshPressed,
} from "./messages.ts";
import { checkout, coupon, login, refresh } from "./scenario.ts";

const ItemRow = view<{ item: () => Item }>((_, { item }) => (
  <li>
    <span>{item().id}</span>
    <span class="price">
      $<b>{item().price}</b>
    </span>
  </li>
));

const CouponView = view(({ ask, emit }) => (
  <Switch on={ask(coupon)}>
    {{
      unused: () => (
        <p>
          <button onClick={() => emit(CouponPressed)}>Use the $100 off coupon</button>
          <Show when={ask(coupon).step === "refused"}>
            <span role="alert">Cannot be applied while paying</span>
          </Show>
        </p>
      ),
      refused: "unused",
      used: () => <p>The coupon has been used</p>,
    }}
  </Switch>
));

const CartView = view(({ ask, emit }) => {
  const shopping = () => ask(checkout).step === "idle";
  return (
    <section class="cart">
      <h2>Cart</h2>
      <ul>
        <For each={ask(Cart).items} key={(item) => item.id}>
          {(item) => <ItemRow item={item} />}
        </For>
      </ul>
      <p>
        Total: $<b>{ask(total)}</b>
      </p>
      <CouponView />
      <div>
        <button disabled={!shopping()} onClick={() => emit(AddPressed)}>
          Add an item
        </button>
        <button disabled={ask(refresh).step !== "idle"} onClick={() => emit(RefreshPressed)}>
          Update prices
        </button>
        <button disabled={!shopping() || ask(Cart).items.length === 0} onClick={() => emit(CheckoutPressed)}>
          Buy
        </button>
      </div>
      <Switch on={ask(refresh)}>
        {{
          idle: (data) => (
            <Show when={data().failed}>
              <p role="alert">Could not update the prices</p>
            </Show>
          ),
          fetching: null,
        }}
      </Switch>
    </section>
  );
});

const LoginView = view<{ user: () => string }>(({ ask, emit }, { user }) => {
  const verifying = () => ask(maybe(login))?.step === "verifying";
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        emit(LoginSubmitted);
      }}
    >
      <p>{user()}, your login has expired. Enter your code</p>
      <input
        autofocus
        aria-label="Code"
        autocomplete="one-time-code"
        value={ask(LoginForm).code}
        readonly={verifying()}
        onInput={(event) => emit(CodeTyped, secret(event.currentTarget.value))}
      />
      <button aria-disabled={verifying()}>Confirm</button>
      <button type="button" onClick={() => emit(LoginCancelled)}>
        Cancel
      </button>
      <Show when={ask(LoginForm).error}>{(error) => <p role="alert">{error()}</p>}</Show>
    </form>
  );
});

export const ShopView = view(({ ask }) => (
  <main>
    <CartView />
    <Switch on={ask(checkout)}>
      {{
        idle: (data) => <Show when={data().error}>{(error) => <p role="alert">{error()}</p>}</Show>,
        paying: () => <p role="status">Paying…</p>,
        reauth: (data) => <LoginView user={() => data().user} />,
        done: (data) => <p role="status">Purchased (receipt {data().receipt})</p>,
      }}
    </Switch>
  </main>
));
