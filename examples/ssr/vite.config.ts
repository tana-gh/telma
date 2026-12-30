import { defineConfig } from "vite";
import { telma } from "../../src/compiler/vite.ts";

export default defineConfig({
  root: import.meta.dirname,
  // Separate from the other demos, so that they can run at the same time.
  cacheDir: "dist/cache",
  build: { outDir: "dist/client", emptyOutDir: true },
  plugins: [telma({ pages: "entry-server.tsx" })],
});
