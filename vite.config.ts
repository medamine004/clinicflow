import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// base "./" lets the built demo run from any sub-path (GitHub Pages project site).
export default defineConfig({
  base: "./",
  plugins: [react()],
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["./src/web/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "server/**/*.test.ts"],
    coverage: { include: ["src/domain/**", "server/**", "src/data/**"], exclude: ["**/*.test.ts", "server/main.ts"] },
  },
});
