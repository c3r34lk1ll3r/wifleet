// [M2] Frontend unit / component tests (Vitest + React Testing Library).
// Kept apart from vite.config.ts so the build's chunking rules don't apply.
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test/setup.ts"],
    css: false,
  },
});
