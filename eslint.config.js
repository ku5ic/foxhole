import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import unicorn from "eslint-plugin-unicorn";

const ENGINE_IMPORTS = {
  group: ["axe-core", "axe-core/*", "lighthouse", "lighthouse/*", "playwright", "playwright/*"],
  message: "axe-core, Lighthouse and Playwright are imported only in src/runner/.",
};

const RUNNER_IMPORTS = {
  group: ["**/runner/**"],
  message: "MCP tools and CLI commands delegate to src/audit/, never to src/runner/.",
};

// The architecture rules in CLAUDE.md, as import restrictions. One config object per file set,
// because a later object's options for the same rule replace an earlier one's.
function restrictImports(files, ignores, patterns) {
  return {
    files,
    ignores,
    rules: { "@typescript-eslint/no-restricted-imports": ["error", { patterns }] },
  };
}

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
  restrictImports(["src/**/*.ts"], ["src/runner/**", "src/mcp/**", "src/cli/**"], [ENGINE_IMPORTS]),
  restrictImports(["src/mcp/**/*.ts", "src/cli/**/*.ts"], [], [ENGINE_IMPORTS, RUNNER_IMPORTS]),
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
