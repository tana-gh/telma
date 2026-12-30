// State and scenarios can be tested without a page.
import { bind, createApp, replace } from "telmajs";
import { beforeEach, expect, test, vi } from "vitest";
import { saveMemo } from "./api.ts";
import { CancelPressed, RemovePressed, SavePressed } from "./messages.ts";
import { removing } from "./removing.ts";
import { saving } from "./saving.ts";
import { App, Draft, Memos } from "./state.ts";

const save = vi.fn(async (): Promise<void> => {});

const text = bind(Draft, "text");
const start = () =>
  createApp({
    root: App,
    scenarios: [saving, removing],
    services: [replace(saveMemo, save)], // Use this instead of the real one
    newId: () => "1",
  });
beforeEach(() => void save.mockReset().mockResolvedValue());

test("saving adds the memo to the list and empties the draft", async () => {
  const app = start();
  app.input(text, " Buy milk ");
  app.emit(SavePressed);
  expect(app.ask(saving).step).toBe("sending");

  await vi.waitFor(() => expect(app.ask(saving).step).toBe("writing"));
  expect(app.ask(Memos).items).toEqual([{ id: "1", text: "Buy milk" }]);
  expect(app.ask(Draft).text).toBe("");
});

test("after a failure the draft remains and can be saved again", async () => {
  save.mockRejectedValueOnce(new Error("Network error"));
  const app = start();
  app.input(text, "Buy milk");
  app.emit(SavePressed);
  await vi.waitFor(() => expect(app.ask(saving).step).toBe("failed"));
  expect(app.ask(Draft).text).toBe("Buy milk");

  app.emit(SavePressed);
  await vi.waitFor(() => expect(app.ask(Memos).items).toHaveLength(1));
});

test("canceling while sending leaves the list unchanged", async () => {
  const app = start();
  app.input(text, "Buy milk");
  app.emit(SavePressed);
  app.emit(CancelPressed);
  await Promise.resolve();
  expect(app.ask(saving).step).toBe("writing");
  expect(app.ask(Memos).items).toEqual([]);
});

test("saving without writing anything does nothing", () => {
  const app = start();
  app.emit(SavePressed);
  expect(app.ask(saving).step).toBe("writing");
});

test("input while sending does not change the draft", () => {
  const app = start();
  app.input(text, "Buy milk");
  app.emit(SavePressed);
  app.input(text, "Buy eggs");
  expect(app.ask(Draft).text).toBe("Buy milk");
});

test("a saved memo can be deleted", async () => {
  const app = start();
  app.input(text, "Buy milk");
  app.emit(SavePressed);
  await vi.waitFor(() => expect(app.ask(Memos).items).toHaveLength(1));
  app.emit(RemovePressed, "1");
  expect(app.ask(Memos).items).toEqual([]);
});
