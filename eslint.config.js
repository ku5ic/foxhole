// @ts-nocheck
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import unicorn from "eslint-plugin-unicorn";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "bin/**", "eslint.config.js"] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    plugins: {
      unicorn,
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
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "@typescript-eslint/explicit-function-return-type": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.eslint.json",
      },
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
);
