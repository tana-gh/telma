import { join, resolve } from "node:path";
import type { BrowserContext } from "playwright";
import { expect } from "vitest";

const DIR = resolve(import.meta.dirname, "../tmp/failures");

/**
 * Records the screens, requests and console of a browser context. Call the returned function to end it.
 * If the test failed, keeps the recording. To open it: pnpm exec playwright show-trace <file>
 */
export async function record(context: BrowserContext): Promise<(failed: boolean) => Promise<void>> {
  const name = expect
    .getState()
    .currentTestName!.replace(/[^\w]+/g, "-")
    .slice(0, 80);
  await context.tracing.start({ screenshots: true, snapshots: true });
  return async (failed) => {
    const path = join(DIR, `${name}-${Date.now()}.zip`);
    await context.tracing.stop(failed ? { path } : {});
    if (failed) console.error(`Recorded what the page did in ${path}`);
    await context.close();
  };
}
