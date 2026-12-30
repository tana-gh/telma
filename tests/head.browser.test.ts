import { afterEach, expect, test } from "vitest";
import { command, createApp, query, store } from "telmajs";
import { syncHead, type Head } from "telmajs/head";

const Data = store("data", { state: { title: "One", description: "", other: 0 } });
const Set = command("Set", Data, (s, change: Partial<typeof Data.initial>) => {
  Object.assign(s, change);
});
const head = query(Data, (s): Head => ({
  title: s.title,
  meta: [
    { property: "og:title", content: "Fixed" },
    ...(s.description ? [{ name: "description", content: s.description }] : []),
  ],
}));

const own = () => [...document.head.querySelectorAll("[data-telma]")];
const before = document.title;
let stop = () => {};
afterEach(() => {
  stop();
  own().forEach((element) => element.remove());
  document.title = before;
});

test("follows the state, changing only the tags whose contents differ", async () => {
  const fixed = document.head.childElementCount;
  const app = createApp({ root: Data });
  stop = syncHead(app, head);
  const [first] = own();
  expect([document.title, own().length]).toEqual(["One", 1]);

  let changes = 0;
  const observer = new MutationObserver((records) => (changes += records.length));
  observer.observe(document.head, { subtree: true, childList: true, characterData: true, attributes: true });
  app.trySend(Set, { other: 1 });
  await Promise.resolve();
  expect(changes).toBe(0);
  observer.disconnect();

  app.trySend(Set, { title: "Two", description: "a" });
  expect([document.title, own()[0] === first, own().map((e) => e.getAttribute("content"))]).toEqual([
    "Two",
    true,
    ["Fixed", "a"],
  ]);
  app.trySend(Set, { description: "b" });
  expect(own().map((e) => e.getAttribute("content"))).toEqual(["Fixed", "b"]);
  app.travel(0);
  expect([document.title, own().length]).toEqual(["One", 1]);
  app.returnToLive();
  expect(document.title).toBe("Two");
  app.trySend(Set, { description: "" });
  expect(document.head.childElementCount - fixed).toBeLessThanOrEqual(2); // One tag, and <title> if there was none

  stop();
  app.trySend(Set, { title: "Three" });
  expect(document.title).toBe("Two");
});
