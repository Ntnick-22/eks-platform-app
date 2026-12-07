import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Vitest: components render in a simulated browser (jsdom); fetch is mocked per test
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.js"],
    restoreMocks: true,
    // Only with --coverage (npm run test:coverage; CI's sonar workflow). lcov is the format
    // SonarQube Cloud reads (sonar-project.properties); text prints the table in the log.
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**"],
      exclude: ["src/**/*.test.*", "src/test/**"],
    },
  },
});
