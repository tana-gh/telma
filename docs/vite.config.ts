import { defineConfig } from "vite";
import { telma } from "telmajs/vite";
import { articles } from "./scripts/articles.ts";
import { demos } from "./scripts/demos.ts";

export default defineConfig({
  root: import.meta.dirname,
  base: "/telma/",
  // Telma then tells apart production from development in the same way as in the browser.
  ssr: { noExternal: true },
  plugins: [demos(), articles(), telma({ pages: "src/entry-server.tsx" })],
});
