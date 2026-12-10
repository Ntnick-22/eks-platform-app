import { defineConfig } from "vite";

// Plain JavaScript modules, no framework: index.html loads src/platform/main.js.
export default defineConfig({
  test: {
    // Vitest: a simulated browser (jsdom) for the modules that touch the DOM; fetch is mocked per test
    environment: "jsdom",
    restoreMocks: true,
    // Only with --coverage (npm run test:coverage; CI's sonar workflow). lcov is the format
    // SonarQube Cloud reads (sonar-project.properties); text prints the table in the log.
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      // Measured: the logic (src/platform/lib). Not measured: main.js, the page's drawing and
      // animation code (SVG paths, timers), which jsdom cannot run; it is checked by eye locally
      // and by the container smoke test. Same list in sonar-project.properties.
      include: ["src/**"],
      exclude: ["src/**/*.test.*", "src/**/*.css", "src/platform/main.js", "src/platform/game/**"],
    },
  },
});
