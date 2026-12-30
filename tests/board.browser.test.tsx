import { afterEach, beforeAll, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
// Dragging depends on where the columns are, so lay them out as on the real page.
import "../examples/board/style.css";
import { Conflict, type Card, type Change, type Op } from "../examples/board/types.ts";
import { App, Pending } from "../examples/board/state.ts";
import { fetchBoard, saveCard, watchChanges } from "../examples/board/api.ts";
import { board } from "../examples/board/scenario.ts";
import { BoardView } from "../examples/board/view.tsx";
import { mount } from "./mount.ts";
import { createApp, replace, type Out } from "../src/index.ts";
import { controlled } from "./helpers.ts";

let cleanup = () => {};
// Wide enough for the columns to be side by side.
beforeAll(() => page.viewport(1000, 800));
afterEach(() => cleanup());

const card = (id: string, column: Card["column"], order: number, more: Partial<Card> = {}): Card => ({
  id,
  title: `Card ${id}`,
  body: "",
  column,
  order,
  version: 1,
  ...more,
});
const three = [card("a", "todo", 1), card("b", "todo", 2), card("c", "doing", 1)];

async function setup(cards = three) {
  const save = controlled<Op, Card>();
  let out!: Out<{ changes: Change[]; until: number }>;
  const services = [
    replace(fetchBoard, async () => ({ cards, until: 0 })),
    replace(saveCard, save.task),
    replace(watchChanges, (_, to) => {
      out = to;
    }),
  ];
  const errors: unknown[] = [];
  const app = createApp({ root: App, scenarios: [board], services, onError: (e) => errors.push(e) });
  const unmount = mount(app, <BoardView />, document.body);
  cleanup = () => (unmount(), app.dispose());
  await expect.element(page.getByRole("button", { name: "Card a", exact: true })).toBeVisible();
  return { app, save: save.calls, errors, receive: (...changes: Change[]) => out.next({ changes, until: 1 }) };
}
const handle = (id: string) => page.getByRole("button", { name: `Move “Card ${id}”` });
const title = (id: string) => page.getByRole("button", { name: `Card ${id}`, exact: true });
const layout = () =>
  [...document.querySelectorAll("[data-column]")]
    .map((c) => [...c.querySelectorAll<HTMLElement>("[data-card]")].map((x) => x.dataset.card).join(""))
    .join("|");

const fire = (type: string, target: Element, x: number, y: number, pointerType = "mouse") =>
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType }),
  );
const centerOf = (element: Element): [number, number] => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return [left + width / 2, top + height / 2];
};

test("the focus is kept when moving across columns with the keyboard", async () => {
  const { app, save, errors } = await setup();
  handle("a").element().focus();
  await userEvent.keyboard("{Enter}{ArrowDown}");
  expect(layout()).toBe("ba|c|");
  await expect.element(handle("a")).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(handle("a")).toHaveFocus();
  expect(document.querySelector("[aria-live]")!.textContent).toContain("“Card a”: number 2 in In progress");
  await userEvent.keyboard("{ArrowUp}");
  expect(layout()).toBe("b|ac|");
  expect(save).toHaveLength(0);
  await userEvent.keyboard("{Enter}");
  expect(save[0]!.args.patch.column).toBe("doing");
  await expect.element(handle("a")).toHaveFocus();
  await expect.element(handle("a")).toHaveAttribute("aria-pressed", "false");

  // Esc, and moving elsewhere, put it back.
  await userEvent.keyboard("{Enter}{ArrowRight}");
  expect(layout()).toBe("b|c|a");
  await userEvent.keyboard("{Escape}");
  expect(layout()).toBe("b|ac|");
  handle("a").element().focus();
  await userEvent.keyboard("{Enter}{ArrowRight}{Tab}");
  expect(layout()).toBe("b|ac|");
  expect(app.ask(Pending).ops).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("moving with the mouse adds to the history only when the place changes", async () => {
  const { app, save } = await setup();
  const before = app.history.length;
  await userEvent.dragAndDrop(title("a"), title("c"), { targetPosition: { x: 20, y: 2 } });
  expect(layout()).toBe("b|ac|");
  expect(save[0]!.args).toMatchObject({ card: "a", patch: { column: "doing" } });
  const names = app.history.slice(before).map((e) => e.cause.name);
  expect(names[0]).toBe("Lifted");
  expect(names.at(-1)).toBe("Dropped");
  expect(names.length).toBeLessThanOrEqual(6);
  expect(document.querySelector("dialog")).toBeNull();
});

test("with touch, only the handle moves a card", async () => {
  await setup();
  const [x, y] = centerOf(title("a").element());
  const [toX, toY] = centerOf(document.querySelector('[data-column="done"]')!);
  fire("pointerdown", title("a").element(), x, y, "touch");
  fire("pointermove", title("a").element(), toX, toY, "touch");
  expect(layout()).toBe("ab|c|");
});

test("only a card that failed to save offers to send again or undo", async () => {
  const { save } = await setup();
  for (const id of ["a", "b"]) {
    handle(id).element().focus();
    await userEvent.keyboard("{Enter}{ArrowRight}{Enter}");
  }
  await save[0]!.fail(new Error());
  const alert = page.getByRole("alert");
  await expect.element(page.getByText(/Could not save/)).toBeVisible();
  expect(alert.elements()).toHaveLength(1);
  expect(alert.element().closest<HTMLElement>("[data-card]")!.dataset.card).toBe("a");
  await page.getByRole("button", { name: "Send again" }).click();
  expect(save[2]!.args.id).toBe(save[0]!.args.id);
  await save[2]!.fail(new Error());
  await page.getByRole("button", { name: "Undo" }).click();
  expect(layout().split("|")[0]).toBe("a");
});

test("the filter and other people's changes show up on the page", async () => {
  const { receive } = await setup();
  receive(card("d", "done", 1));
  expect(layout()).toBe("ab|c|d");
  await page.getByLabelText("Filter").fill("Card b");
  expect(layout()).toBe("b||");
});

test("the details can be edited, with a choice when discarding and when someone else rewrote the card", async () => {
  const { save, receive } = await setup();
  await title("a").click();
  const input = page.getByLabelText("Title");
  await expect.element(input).toHaveFocus();
  await input.fill("Mine");
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("button", { name: "Keep editing" })).toHaveFocus();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect.element(input).toHaveValue("Mine");

  receive(card("a", "todo", 1, { title: "Theirs", version: 2 }));
  await expect.element(page.getByText(/has rewritten/)).toBeVisible();
  await page.getByRole("button", { name: "Keep editing mine" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  expect(document.querySelector("dialog")).toBeNull();
  expect(save[0]!.args).toMatchObject({ version: 2, patch: { title: "Mine" } });

  // If the save loses, my text can be opened to choose between the two.
  await save[0]!.fail(new Conflict(card("a", "todo", 1, { title: "Theirs 2", version: 3 })));
  await page.getByRole("button", { name: "Open “Mine” and choose" }).click();
  await expect.element(input).toHaveValue("Mine");
  await page.getByRole("button", { name: "Use theirs" }).click();
  await expect.element(input).toHaveValue("Theirs 2");

  receive({ id: "a", deleted: true });
  await expect.element(page.getByText(/Someone else deleted/)).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  expect(document.querySelector("dialog")).toBeNull();
});
