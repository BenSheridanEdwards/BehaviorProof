import tseslint from "typescript-eslint";
import base from "./eslint.config.js";

// Declarative-style rules, as warnings only. `pnpm run lint` fails on any
// warning (`--max-warnings 0`), so these rules live here and run with
// `pnpm run lint:declarative`, outside every gate. They report; they do not
// block. Lint the same files as `pnpm run lint` by reusing its ignores.
const ignores = base.filter(
  (config) => config.ignores && Object.keys(config).length === 1,
);

const loop = (selector, tag, message) => ({
  selector,
  message: `[${tag}] ${message}`,
});

export default tseslint.config(...ignores, {
  files: ["**/*.{ts,tsx,mts,cts,js,mjs,cjs}"],
  languageOptions: { parser: tseslint.parser },
  // Inline exceptions are refused here too. ADR 0012.
  linterOptions: {
    noInlineConfig: true,
    reportUnusedDisableDirectives: "off",
  },
  rules: {
    "no-restricted-syntax": [
      "warn",
      loop(
        "ForStatement",
        "ForStatement",
        "Prefer declarative iteration: map/filter/reduce/flatMap/some/every/find/Object.entries/Array.from instead of a for loop.",
      ),
      loop(
        "ForInStatement",
        "ForInStatement",
        "Prefer Object.keys/Object.entries with map/filter/reduce/flatMap/some/every/find/Array.from instead of for...in.",
      ),
      loop(
        "ForOfStatement[await=false]",
        "ForOfStatement",
        "Prefer map/filter/reduce/flatMap/some/every/find/Object.entries/Array.from instead of for...of.",
      ),
      loop(
        "WhileStatement",
        "WhileStatement",
        "Prefer declarative iteration (map/filter/reduce/flatMap/some/every/find/Object.entries/Array.from) instead of while.",
      ),
      loop(
        "DoWhileStatement",
        "DoWhileStatement",
        "Prefer declarative iteration (map/filter/reduce/flatMap/some/every/find/Object.entries/Array.from) instead of do...while.",
      ),
    ],
    "no-param-reassign": ["warn", { props: true }],
    "no-var": "warn",
    "no-plusplus": "warn",
    "prefer-const": "warn",
    "prefer-arrow-callback": "warn",
    "array-callback-return": "warn",
  },
});
