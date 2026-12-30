import { SECRET_KEY, SecretBox } from "./secret.ts";

// Frozen objects that have already been checked, so that structurally shared parts aren't checked again.
const checked = new WeakSet<object>();

/** Makes sure a value can be saved as JSON and restored. */
export function assertPlain(value: unknown, path: string, parents: object[] = []): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (Number.isFinite(value)) return;
    throw new Error(`${path} is a number that cannot be saved: ${value}`);
  }
  if (typeof value !== "object") {
    throw new Error(`${path} is a value that cannot be saved: ${typeof value}`);
  }
  if (value instanceof SecretBox || checked.has(value)) return;
  if (parents.includes(value)) throw new Error(`${path} contains a circular reference`);

  const next = [...parents, value];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertPlain(value[i], `${path}[${i}]`, next);
  } else {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(`${path} is an object that cannot be saved: ${proto.constructor?.name}`);
    }
    if (Object.hasOwn(value, SECRET_KEY)) {
      throw new Error(`${path} cannot use the name "${SECRET_KEY}"`);
    }
    for (const [key, child] of Object.entries(value)) {
      // JSON omits undefined properties, which doesn't change what is read back.
      if (child !== undefined) assertPlain(child, `${path}.${key}`, next);
    }
  }
  if (Object.isFrozen(value)) checked.add(value);
}

/** Makes a copy. Secret values keep their contents; markers in saved data become values whose contents are lost. */
export function clonePlain<T>(value: T): T {
  if (typeof value !== "object" || value === null || value instanceof SecretBox) return value;
  if (Array.isArray(value)) return value.map(clonePlain) as T;
  if (Object.hasOwn(value, SECRET_KEY)) return new SecretBox(null) as T;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clonePlain(v)])) as T;
}
