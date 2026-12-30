// What the tests of the router share: showing an app at a URL, and waiting for the browser.
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { App } from "telmajs";
import { mount } from "telmajs/dom";
import { RouterView, syncRoutes, type SyncRoutesOptions } from "telmajs/router";
import { markHistory, returnToMark, roomInHistory } from "./history-limit.ts";

export const BASE = "/_t";

/** What to undo after the test, last first. */
export const cleanups: (() => void)[] = [];
export function cleanUp(): void {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
}

/** Undoes everything after each test, including moves in the browser history. */
export function cleanUpHistory(changes = 20): void {
  beforeEach(async () => {
    await roomInHistory(changes);
    markHistory();
  }, 15_000);
  afterEach(async () => {
    cleanUp();
    await pass(); // A back or forward may still be under way
    await returnToMark();
  });
}

/** Shows the pages of an app until the test ends. */
export function show(app: App, options?: SyncRoutesOptions): HTMLElement {
  const target = document.body.appendChild(document.createElement("div"));
  cleanups.push(() => target.remove());
  cleanups.push(() => app.dispose());
  cleanups.push(syncRoutes(app, options));
  cleanups.push(mount(app, RouterView(), target));
  return target;
}

export const path = () => location.pathname.slice(BASE.length) + location.search + location.hash;
export const title = () =>
  document.querySelector("main h1")?.textContent ?? document.querySelector("main")?.textContent;
export const status = () => document.querySelector("#status")!.textContent;
export const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();

export const until = (check: () => void) => vi.waitFor(check, { timeout: 3000, interval: 5 });
export const arrive = (at: string, heading: string) => until(() => expect([path(), title()]).toEqual([at, heading]));
/** Gives something that shouldn't happen the time to happen. */
export const pass = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
