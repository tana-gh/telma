declare const secretType: unique symbol;

/**
 * A value whose contents are never saved or shown. As JSON it is only a marker without the contents.
 * The contents exist only in memory. While they remain in the history, time travel can bring them back.
 */
export interface Secret<T> {
  readonly [secretType]: T;
}

/** Tried to reveal a value whose contents were lost when restoring from saved state. */
export class SecretLostError extends Error {
  constructor() {
    super("Secret values are not saved, so they cannot be revealed after a restore");
  }
}

/** Marks where a secret value was in saved data. */
export const SECRET_KEY = "$secret";

export class SecretBox {
  readonly #content: { readonly value: unknown } | null;
  constructor(content: { readonly value: unknown } | null) {
    this.#content = content;
    Object.freeze(this);
  }
  get lost(): boolean {
    return this.#content === null;
  }
  open(): unknown {
    if (!this.#content) throw new SecretLostError();
    return this.#content.value;
  }
  toJSON() {
    return { [SECRET_KEY]: true };
  }
  toString() {
    return "[secret]";
  }
}

/** Wraps a value. Wherever it goes (state, messages, step data), its contents are not saved. */
export function secret<T>(value: T): Secret<T> {
  return new SecretBox({ value }) as unknown as Secret<T>;
}

/** Takes out the contents. Use it only where needed, such as right before a request. */
export function reveal<T>(secret: Secret<T>): T {
  return (secret as unknown as SecretBox).open() as T;
}

/** Whether the contents were lost by a restore. */
export function isLost(secret: Secret<unknown>): boolean {
  return (secret as unknown as SecretBox).lost;
}
