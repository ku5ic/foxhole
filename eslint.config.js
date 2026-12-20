import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import unicorn from "eslint-plugin-unicorn";

export default defineConfig([
  globalIgnores(["dist/**", "coverage/**", ".claude/**"]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    plugins: { unicorn },
    linterOptions: {
      noInlineConfig: true,
      reportUnusedDisableDirectives: "error",
    },
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.eslint.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      ...unicorn.configs.recommended.rules,
      "unicorn/name-replacements": "off",
      "unicorn/no-process-exit": "off",
      "unicorn/prefer-module": "off",
      "unicorn/no-null": "off",
      "unicorn/catch-error-name": "off",
      "unicorn/filename-case": "off",
      "unicorn/no-array-sort": "off",
      // Booleans mirror report fields and CLI flags (`passed`, `quiet`); renaming them
      // here would split one name across the schema and the code.
      "unicorn/consistent-boolean-name": "off",
      // A typed mock resolving to nothing must still pass `undefined`.
      "unicorn/no-useless-undefined": ["error", { checkArguments: false }],
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "@typescript-eslint/explicit-function-return-type": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/prefer-readonly": "error",
      "@typescript-eslint/no-import-type-side-effects": "error",
      "@typescript-eslint/consistent-type-exports": "error",
      "@typescript-eslint/strict-boolean-expressions": "error",
      "@typescript-eslint/no-unsafe-type-assertion": "error",
      "no-restricted-syntax": [
        "error",
        { selector: "ExportDefaultDeclaration", message: "Use named exports." },
        { selector: "TSNonNullExpression", message: "Narrow the type instead of asserting." },
      ],
      eqeqeq: "error",
      "no-console": "error",
      complexity: ["error", 10],
      "max-depth": ["error", 3],
    },
  },
  {
    // Size limits for source; the catalog files are rule data, one row per rule.
    files: ["src/**/*.ts"],
    ignores: [
      "src/catalog/axe.ts",
      "src/catalog/lighthouse.ts",
      "src/catalog/semantic.ts",
      "src/catalog/bundle.ts",
    ],
    rules: {
      "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
      "max-lines-per-function": ["error", { max: 50, skipBlankLines: true, skipComments: true }],
      "max-params": ["error", 4],
    },
  },
  {
    // Folder direction and cycles are in .dependency-cruiser.js.
    files: ["src/**/*.ts"],
    ignores: ["src/runner/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "axe-core",
                "axe-core/*",
                "lighthouse",
                "lighthouse/*",
                "playwright",
                "playwright/*",
              ],
              message: "axe-core, Lighthouse and Playwright are imported only in src/runner/.",
            },
          ],
        },
      ],
    },
  },
  {
    // Only browser.ts launches Chromium; other runners take Playwright types.
    files: ["src/runner/**/*.ts"],
    ignores: ["src/runner/browser.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["playwright", "playwright/*"],
              allowTypeImports: true,
              message: "Playwright is launched only in src/runner/browser.ts.",
            },
          ],
        },
      ],
    },
  },
  {
    // The one helper that builds partial engine fakes for tests, so the assertion lives once.
    files: ["tests/helpers/fake.ts"],
    rules: { "@typescript-eslint/no-unsafe-type-assertion": "off" },
  },
  {
    // Tests feed http URLs on purpose, to exercise URL validation and the insecure-resource finding.
    files: ["tests/**/*.ts"],
    rules: {
      "unicorn/prefer-https": "off",
      // Spies and fixtures assigned in beforeEach to a describe-level `let` are the Vitest idiom.
      "unicorn/no-top-level-assignment-in-function": "off",
    },
  },
  {
    // Tool configs must default-export, and the plain .js files carry no types to check.
    files: ["*.js", "*.ts", "bin/*.js"],
    rules: { "no-restricted-syntax": "off" },
  },
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
    rules: { "@typescript-eslint/explicit-function-return-type": "off" },
  },
]);
