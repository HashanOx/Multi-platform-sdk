import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "templates/**",
      "examples/**",
      "commands/**",
      "hub/**",
      "data/**",
      "sessions/**",
      ".polydev/**",
      "coverage/**",
      "*.tgz"
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended.map((cfg) => ({ ...cfg, files: ["**/*.ts"] })),
  {
    files: ["**/*.ts"],
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { sourceType: "module" }
    },
    rules: {
      // The SDK normalizes loosely-typed platform payloads by design.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-unsafe-function-type": "off",
      "@typescript-eslint/no-namespace": "off",
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-this-alias": ["error", { allowedNames: ["adapter", "self"] }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }
      ],
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-control-regex": "off",
      "no-useless-escape": "off",
      "no-cond-assign": "off",
      "no-var": "error",
      "prefer-const": "warn"
    }
  },
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: {
      globals: { ...globals.node }
    },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-control-regex": "off",
      "no-useless-escape": "off",
      "no-cond-assign": "off",
      "no-var": "error",
      "prefer-const": "warn"
    }
  }
);
