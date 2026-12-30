// Runs the tests that need a page in Firefox and WebKit, the engine of Safari: pnpm test:browsers
import { defineConfig } from "vitest/config";
import { telma } from "./src/compiler/vite.ts";
import { pageTests } from "./vitest.config.ts";

export default defineConfig({
  test: {
    projects: [
      ...pageTests(["firefox", "webkit"]),
      {
        // Opens the browsers by itself, since it moves between documents.
        plugins: [telma()],
        test: { name: "documents", include: ["tests/templates.test.ts"], env: { BROWSERS: "firefox,webkit" } },
      },
    ],
  },
});
