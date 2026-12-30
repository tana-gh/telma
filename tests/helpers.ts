/** Waits until promises that have settled, and what follows from them, are done. */
export const flush = () => new Promise<void>((resolve) => setTimeout(resolve));

/** What comes back after saving as JSON. */
export const reload = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Numbers from 0 up to but not including n that look random, but are the same every time. */
export function randomFrom(seed: number) {
  return (n: number) => (seed = (seed * 48271) % 2147483647) % n;
}

/** Chooses items that look random, but are the same every time. */
export function pickFrom(seed: number) {
  const random = randomFrom(seed);
  return <T>(items: readonly T[]): T => items[random(items.length)]!;
}

/** An async task that records its calls and whose completion the test controls. */
export function controlled<A, R>() {
  const calls: {
    args: A;
    signal: AbortSignal;
    ok: (result: R) => Promise<void>;
    fail: (error: Error) => Promise<void>;
  }[] = [];
  const task = (args: A, signal: AbortSignal) => {
    const { promise, resolve, reject } = Promise.withResolvers<R>();
    calls.push({
      args,
      signal,
      ok: (result) => (resolve(result), flush()),
      fail: (error) => (reject(error), flush()),
    });
    return promise;
  };
  return { task, calls };
}
