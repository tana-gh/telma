import { defineConfig } from "vite";
import { telma } from "./src/compiler/vite.ts";

export default defineConfig({
  plugins: [telma()],
});
