// @ts-check
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

// Room and player text is hostile: no HTML sinks anywhere (docs/design-web.md §7).
const htmlSinks = [
  { object: "document", property: "write", message: "No document.write: room text is hostile." },
  { object: "document", property: "writeln", message: "No document.writeln: room text is hostile." },
];
const sinkSyntax = [
  { selector: "MemberExpression[property.name='innerHTML']", message: "No innerHTML: render text as React children." },
  { selector: "MemberExpression[property.name='outerHTML']", message: "No outerHTML: render text as React children." },
  { selector: "MemberExpression[property.name='insertAdjacentHTML']", message: "No insertAdjacentHTML." },
  { selector: "CallExpression[callee.name='eval']", message: "No eval." },
  { selector: "NewExpression[callee.name='Function']", message: "No new Function." },
  { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: "No dangerouslySetInnerHTML." },
];

export default defineConfig(
  {
    ignores: ["dist", "node_modules", "test-results", "playwright-report", "src/scene/scene.ts", "src/scene/sprites_gen.ts", "e2e/realms"],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "no-restricted-properties": ["error", ...htmlSinks],
      "no-restricted-syntax": ["error", ...sinkSyntax],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}", "test/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { react, "react-hooks": reactHooks, "jsx-a11y": jsxA11y },
    settings: { react: { version: "19" } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      "react/no-danger": "error",
      "react/jsx-no-target-blank": "error",
      "react/jsx-key": "error",
      "react/no-array-index-key": "warn",
    },
  },
  {
    files: ["e2e/**/*.ts", "scripts/**/*.mjs", "*.config.ts", "*.config.js"],
    languageOptions: { globals: globals.node },
  },
  { files: ["**/*.js", "**/*.mjs"], extends: [tseslint.configs.disableTypeChecked] },
);
