// ESLint (flat config). Runs in CI's check job inside the build stage image: `npm run lint`.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";

export default defineConfig([
  globalIgnores(["dist", "coverage"]), // build output and test coverage reports, not source
  {
    files: ["**/*.js"],
    // core JS mistakes: unused/undefined variables, the same name declared twice, unreachable code...
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.browser, // window, document, fetch... are defined in the browser
    },
  },
]);
