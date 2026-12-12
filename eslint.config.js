import js from "@eslint/js";
import hooks from "eslint-plugin-react-hooks";
import ts from "typescript-eslint";

export default ts.config(
  { ignores: ["dist/**", "referencia/**", "node_modules/**", "**/node_modules/**", ".tmp/**", ".pgdata/**", "test-results/**", "playwright-report/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-undef": "off",
      // As linhas do banco chegam sem tipo estático (como no get_details do legado).
      "@typescript-eslint/no-explicit-any": "off",
      // `const { key, ...row }` é usado para retirar a chave de interface antes do envio.
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true, argsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["apps/web/src/**/*.tsx"],
    plugins: { "react-hooks": hooks },
    rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "warn" },
  },
  { files: ["**/*.{js,mjs}"], languageOptions: { globals: { process: "readonly", console: "readonly" } } },
  { files: ["conferir.mjs", "preparar.mjs"], rules: { "no-empty": "off", "no-unused-vars": "off" } },
);
