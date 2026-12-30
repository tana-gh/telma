import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { SessionExpired } from "../examples/reauth/types.ts";
import { App } from "../examples/reauth/state.ts";
import { checkout, coupon, refresh } from "../examples/reauth/scenario.ts";
import { ShopView } from "../examples/reauth/view.tsx";
import { mount } from "../src/dom.ts";
import { createApp } from "../src/index.ts";
import { fakeServices } from "./fake-services.ts";

let cleanup = () => {};
afterEach(() => cleanup());

function setup() {
  const { services, ...calls } = fakeServices();
  const app = createApp({ root: App, scenarios: [checkout, refresh, coupon], services, newId: () => "key" });
  const unmount = mount(app, ShopView({}), document.body);
  cleanup = () => (unmount(), app.dispose());
  return { app, ...calls };
}

const button = (name: string) => page.getByRole("button", { name });

test("goes from an expired login to a completed purchase using only the page", async () => {
  const { app, pay, verify } = setup();
  await expect.element(button("Buy")).toBeDisabled();
  await button("Add an item").click();
  await button("Add an item").click();
  await expect.element(page.getByText("Total: $300")).toBeVisible();

  await button("Buy").click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Paying…");
  await expect.element(button("Add an item")).toBeDisabled();
  await pay[0]!.fail(new SessionExpired());

  const code = page.getByLabelText("Code");
  await expect.element(code).toHaveFocus();
  await code.fill("0000");
  await button("Confirm").click();
  await expect.element(code).toHaveAttribute("readonly");
  await verify[0]!.fail(new Error());
  await expect.element(page.getByRole("alert")).toHaveTextContent("The code is incorrect");
  await expect.element(code).toHaveValue("");

  await code.fill("1234");
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  await button("Confirm").click();
  expect(verify[1]!.args.code).toBe("1234");
  await verify[1]!.ok();
  await expect.element(code).not.toBeInTheDocument();
  await pay[1]!.ok({ receipt: "r-1" });
  await expect.element(page.getByRole("status")).toHaveTextContent("Purchased (receipt r-1)");
  await expect.element(page.getByText("Total: $0")).toBeVisible();

  // Going back to the past shows the page as it was then.
  const past = app.history.find((e) => e.snapshot.scenarios.checkout!.step === "reauth")!;
  app.travel(past.seq);
  await expect.element(code).toBeVisible();
  await expect.element(page.getByText("Total: $300")).toBeVisible();
  app.returnToLive();
  await expect.element(page.getByRole("status")).toHaveTextContent("Purchased (receipt r-1)");
});

test("a failed update of the prices says so until it is tried again", async () => {
  const { fetchPrices } = setup();
  const alert = page.getByRole("alert");
  await button("Update prices").click();
  await fetchPrices[0]!.fail(new Error());
  await expect.element(alert).toHaveTextContent("Could not update the prices");
  await button("Update prices").click();
  await expect.element(alert).not.toBeInTheDocument();
});

test("a coupon used while paying is refused with a reason, and works after the payment is given up", async () => {
  const { app, pay } = setup();
  const use = button("Use the $100 off coupon");
  const refused = page.getByText("Cannot be applied while paying");
  await button("Add an item").click();
  await button("Add an item").click();
  await button("Buy").click();
  await use.click();
  await expect.element(refused).toBeVisible();
  await expect.element(page.getByText("Total: $300")).toBeVisible();
  expect(app.history.at(-1)!.blocked).toEqual({ reason: "locked", by: "checkout" });

  await pay[0]!.fail(new Error());
  await expect.element(refused).not.toBeInTheDocument();
  await button("Buy").click(); // The earlier refusal must not show up again during the next payment
  await expect.element(page.getByRole("status")).toBeVisible();
  await expect.element(refused).not.toBeInTheDocument();
  await pay[1]!.fail(new Error("Insufficient funds"));
  await expect.element(page.getByRole("alert")).toHaveTextContent("Insufficient funds");
  await use.click();
  await expect.element(page.getByText("Total: $200")).toBeVisible();
  await expect.element(page.getByText("The coupon has been used")).toBeVisible();
  await button("Buy").click();
  expect(pay[2]!.args.amount).toBe(200);
});
