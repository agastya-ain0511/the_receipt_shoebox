import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    env: { HISAAB_TEST_DEV_IDENTITY: "1" },
    testTimeout: 30_000,
  },
});
