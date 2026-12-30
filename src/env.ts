interface ViteMeta {
  readonly env?: { readonly DEV?: boolean; readonly PROD?: boolean; readonly MODE?: string };
}

// Vite replaces each of these when building. Written out in full so that it can drop the code that isn't needed.

/** Whether to give warnings that only developers need. false without Vite. */
export const IS_DEV = (import.meta as unknown as ViteMeta).env?.DEV ?? false;
/** When run in Node.js without Vite, it isn't treated as production. */
export const IS_PROD = (import.meta as unknown as ViteMeta).env?.PROD ?? false;
/** Whether it runs in Vitest. */
export const IS_TEST = (import.meta as unknown as ViteMeta).env?.MODE === "test";
