import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    include: ["src/**/*.test.ts"],
    include: ["src/**/*.test.ts", "{common,streams,distributions,api}/src/**/*.test.ts"],
  },
});
