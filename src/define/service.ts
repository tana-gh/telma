import type { Out } from "./task.ts";

/** What `run` accepts. */
export type Task<A, R> = (args: A, signal: AbortSignal) => Promise<R>;
/** What `listen` accepts. */
export type Connection<A, T> = (args: A, out: Out<T>) => (() => void) | void;

/** A definition made with `service`. It isn't a function: only `run` and `listen` can use it. */
export interface Service<F> {
  readonly kind: "service";
  readonly name: string;
  readonly real: F;
  readonly onServer?: "run" | "skip" | undefined;
}

/** What `replace` returns. */
export interface Replacement {
  readonly kind: "replacement";
  readonly service: Service<any>;
  readonly by: (args: any, second: any) => unknown;
}

/**
 * Something outside the app that `run` or `listen` uses, such as a request to a server. Unlike a plain function, tests and
 * servers can use something else in its place, by passing `replace` to
 * `createApp` or `createServerApp`.
 *
 * ```ts
 * export const pay = service("pay", async (payment: Payment, signal: AbortSignal) => { ... });
 * ```
 *
 * On a server, a `run` whose service isn't replaced doesn't start. The step waits, and the browser carries on from there
 * by `onRestore`. With `onServer: "run"`, the real one is used on the server too. With `"skip"`, it is left to the
 * browser on purpose, so there is no warning about it during development.
 */
export function service<A, R>(
  name: string,
  real: Task<A, R>,
  options?: { onServer?: "run" | "skip" },
): Service<Task<A, R>>;
export function service<A, T>(name: string, real: Connection<A, T>): Service<Connection<A, T>>;
export function service(
  name: string,
  real: (args: any, second: any) => any,
  { onServer }: { onServer?: "run" | "skip" } = {},
): Service<any> {
  return { kind: "service", name, real, onServer };
}

/** Uses `by` in place of a service, throughout the app it is passed to. Give it to `services` of `createApp` or `createServerApp`. */
export const replace = <F extends (args: any, second: any) => unknown>(
  service: Service<F>,
  by: NoInfer<F>,
): Replacement => ({ kind: "replacement", service, by });
