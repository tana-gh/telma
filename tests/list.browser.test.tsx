import { describe, expect, test, vi } from "vitest";
import { command, store } from "telmajs";
import { For, view } from "telmajs/dom";
import { changesIn, cleanup, Data, Set, show } from "./views.ts";
import { randomFrom } from "./helpers.ts";

test("For works inside tables, and invalid nesting is reported", () => {
  const Table = view(({ ask }) => (
    <table>
      <tbody>
        <For each={ask(Data).rows} key={(n) => n}>
          {(n) => (
            <tr>
              <td>{n()}</td>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  ));
  const { app, root } = show(<Table />);
  app.trySend(Set, { rows: [2, 3, 1] });
  expect(root.querySelectorAll("tr")).toHaveLength(3);
  expect(root.textContent).toBe("231");
  cleanup();
  const Broken = view(() => (
    <table>
      <tr />
    </table>
  ));
  expect(() => show(<Broken />)).toThrow("nesting that is not valid HTML");
});

test("rows are put in order while moving as few as possible", () => {
  const V = view(({ ask }) => (
    <ul>
      <For each={ask(Data).rows} key={(n) => n}>
        {(n) => <li>{n()},</li>}
      </For>
    </ul>
  ));
  const { app, root } = show(<V />);
  const observer = new MutationObserver(() => {});
  observer.observe(root, { childList: true });
  const inserted = (rows: number[]) => {
    observer.takeRecords();
    app.trySend(Set, { rows });
    expect(root.textContent).toBe(rows.map((n) => `${n},`).join(""));
    return observer.takeRecords().flatMap((record) => [...record.addedNodes]).length;
  };
  expect(inserted([1, 2, 3, 4, 5])).toBe(3);
  expect(inserted([0, 1, 2, 3, 4, 5])).toBe(1);
  expect(inserted([0, 1, 2, 9, 3, 4, 5])).toBe(1);
  expect(inserted([5, 0, 1, 2, 9, 3, 4])).toBe(1);
  expect(inserted([4, 1, 0, 2, 9, 3, 5])).toBe(3);
  /** The most rows that can stay where they are, found by trying every row as the last one. */
  const mostStaying = (from: number[], to: number[]) => {
    const places = to.map((n) => from.indexOf(n)).filter((at) => at >= 0);
    const runs: number[] = [];
    for (const [i, at] of places.entries())
      runs.push(1 + Math.max(0, ...runs.filter((_, j) => j < i && places[j]! < at)));
    return Math.max(0, ...runs);
  };
  // A fixed sequence that looks random, adding, removing and reordering at once
  const random = randomFrom(1);
  let before = [4, 1, 0, 2, 9, 3, 5];
  for (let i = 0; i < 200; i++) {
    const rows = Array.from({ length: 12 }, (_, n) => n).filter(() => random(3) > 0);
    for (let k = rows.length - 1; k > 0; k--) {
      const other = random(k + 1);
      [rows[k], rows[other]] = [rows[other]!, rows[k]!];
    }
    expect(inserted(rows), `${before} -> ${rows}`).toBe(rows.length - mostStaying(before, rows));
    before = rows;
  }
});

describe("a list with keys", () => {
  type Item = { id: string; label: string };
  const Items = store("items", { state: { items: [] as Item[], prefix: "" } });
  const SetItems = command("SetItems", Items, (s, items: Item[]) => {
    s.items = items;
  });
  const Rename = command("Rename", Items, (s, { id, label }: Item) => {
    s.items.find((item) => item.id === id)!.label = label;
  });
  const SetPrefix = command("SetPrefix", Items, (s, prefix: string) => {
    s.prefix = prefix;
  });
  const V = view(({ ask }) => (
    <ul>
      <For each={ask(Items).items} key={(item) => item.id}>
        {(item) => (
          <li>
            <i>{ask(Items).prefix}</i>
            {item().label}
          </li>
        )}
      </For>
    </ul>
  ));
  const itemsOf = (...ids: string[]): Item[] => ids.map((id) => ({ id, label: id.toUpperCase() }));
  const labels = (root: Element) => [...root.children].map((element) => element.textContent);

  test("a change to one item updates only the text of its row", () => {
    const { app, root } = show(<V />, { root: Items });
    app.trySend(SetItems, itemsOf("a", "b", "c"));
    const changes = changesIn(root);
    app.trySend(Rename, { id: "b", label: "X" });
    expect([labels(root), changes()]).toEqual([["A", "X", "C"], ["characterData"]]);
    app.trySend(SetPrefix, "-");
    expect(labels(root)).toEqual(["-A", "-X", "-C"]);
  });

  test("any reordering uses the same elements", () => {
    const { app, root } = show(<V />, { root: Items });
    app.trySend(SetItems, itemsOf("a", "b", "c", "d"));
    const elements = new Map([...root.children].map((element) => [element.textContent!, element]));
    const permute = (ids: string[]): string[][] =>
      ids.length < 2 ? [ids] : ids.flatMap((id, i) => permute(ids.toSpliced(i, 1)).map((rest) => [id, ...rest]));
    for (const ids of permute(["a", "b", "c", "d"])) {
      app.trySend(SetItems, itemsOf(...ids));
      expect(labels(root)).toEqual(ids.map((id) => id.toUpperCase()));
      for (const element of root.children) expect(elements.get(element.textContent!)).toBe(element);
    }
  });

  test("duplicate keys are an error", () => {
    const onError = vi.fn();
    const { app } = show(<V />, { root: Items, onError });
    app.trySend(SetItems, itemsOf("a", "a"));
    expect(String(onError.mock.calls[0]![0])).toContain("Duplicate");
  });
});
