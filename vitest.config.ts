import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text-summary"],
      // The measured coverage when the floors were set; raise them as it grows, never lower them.
      thresholds: { statements: 76, branches: 76, functions: 76, lines: 76 },
    },
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/integration/**"],
        },
      },
      {
        // Launches real Chromium against the built binary, so it runs after `build`.
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          testTimeout: 120_000,
        },
      },
    ],
  },
});
