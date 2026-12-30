import { playwright } from "@vitest/browser-playwright";
import { defineConfig, type TestProjectInlineConfiguration } from "vitest/config";
import { telma } from "./src/compiler/vite.ts";

type BrowserName = "chromium" | "firefox" | "webkit";

/** Vitest writes to this, so each project needs its own. */
const browserOf = (names: BrowserName[]) => ({
  enabled: true,
  headless: true,
  screenshotFailures: false,
  // For Chrome, use the one that is installed. The others have to be those made for Playwright.
  provider: playwright(names.includes("chromium") ? { launchOptions: { channel: "chrome" } } : {}),
  instances: names.map((browser) => ({ browser })),
});

/** The tests that need a page. vitest.browsers.config.ts runs them in other browsers. */
export const pageTests = (names: BrowserName[]): TestProjectInlineConfiguration[] => [
  {
    plugins: [telma()],
    test: {
      name: "browser",
      include: ["tests/**/*.browser.test.{ts,tsx}"],
      browser: browserOf(names),
    },
  },
  {
    // The same tests of views, but starting from HTML made for the server.
    plugins: [telma()],
    test: {
      name: "hydration",
      include: ["tests/*.browser.test.tsx"],
      // Makes the HTML for the server by itself.
      exclude: ["tests/hydrate.browser.test.tsx"],
      env: { FROM_SERVER: "1" },
      browser: browserOf(names),
    },
  },
];

export default defineConfig({
  test: {
    projects: [
      {
        // Some tests use a router, which refers to views.
        plugins: [telma()],
        test: {
          name: "node",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/**/*.browser.test.ts"],
        },
      },
      ...pageTests(["chromium"]),
    ],
  },
});
