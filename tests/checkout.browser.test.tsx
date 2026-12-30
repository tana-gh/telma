import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { createApp, replace } from "telmajs";
import { App } from "../examples/checkout/state.ts";
import { pay } from "../examples/checkout/api.ts";
import { checkout } from "../examples/checkout/scenario.ts";
import { ShopView } from "../examples/checkout/view.tsx";
import { fakePay } from "./fake-pay.ts";
import { mount } from "./mount.ts";

let cleanup = () => {};
afterEach(() => cleanup());

test("a failed payment says why, one can be canceled, and one can be completed", async () => {
  const { pay: fake, calls } = fakePay();
  const app = createApp({ root: App, scenarios: [checkout], services: [replace(pay, fake)] });
  const unmount = mount(app, <ShopView />, document.body);
  cleanup = () => (unmount(), app.dispose());
  const button = (name: string) => page.getByRole("button", { name });
  const alert = page.getByRole("alert");

  await expect.element(button("Buy")).toBeDisabled();
  await button("Add an item").click();
  await button("Add an item").click();
  await expect.element(page.getByText("Total: $300")).toBeVisible();

  await button("Buy").click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Paying…");
  await expect.element(button("Add an item")).not.toBeInTheDocument();
  await calls[0]!.fail(new Error("Insufficient funds"));
  await expect.element(alert).toHaveTextContent("Insufficient funds");

  await button("Buy").click();
  await expect.element(alert).not.toBeInTheDocument();
  await button("Cancel the payment").click();
  expect(calls[1]!.signal.aborted).toBe(true);
  await expect.element(alert).not.toBeInTheDocument();

  await button("Buy").click();
  await calls[2]!.ok("r-1");
  await expect.element(page.getByRole("status")).toHaveTextContent("Purchased (receipt r-1)");
  await expect.element(page.getByText("Total: $0")).toBeVisible();
});
