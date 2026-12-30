// WebKit allows only 100 changes to the browser history per 10 seconds, counting all the test files run in a tab.
// People never move that fast, but tests do.
const KEY = "test-history-changes";
const PERIOD = 10_000;
const LIMIT = 100;

const isWebKit = navigator.userAgent.includes("AppleWebKit") && !navigator.userAgent.includes("Chrome");
const recent = (): number[] =>
  JSON.parse(localStorage.getItem(KEY) ?? "[]").filter((at: number) => Date.now() - at < PERIOD);

if (isWebKit) {
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name].bind(history);
    history[name] = (...args) => {
      localStorage.setItem(KEY, JSON.stringify([...recent(), Date.now()]));
      original(...args);
    };
  }
}

/** Waits until the history can be changed this many times. Give the hook or test more than 10 seconds. */
export async function roomInHistory(changes: number): Promise<void> {
  while (isWebKit && recent().length > LIMIT - changes) await new Promise((resolve) => setTimeout(resolve, 100));
}

// Browsers also keep only 50 entries per tab, and history.length stops growing there. Going back to where a test
// began lets the next one replace what this one added.
const START = "test-start";

/** Remembers the current history entry as the one to go back to. */
export function markHistory(): void {
  history.replaceState({ ...history.state, [START]: true }, "");
}

/** Goes back to the entry marked last. Call it after the app has stopped following the URL. */
export async function returnToMark(): Promise<void> {
  for (let i = 0; i < 50 && !history.state?.[START]; i++) {
    const moved = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
    history.back();
    await moved;
  }
}
