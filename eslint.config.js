import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/*.{js,cjs,mjs}",
      "dist/**",
      "dist-electron/**",
      "node_modules/**",
      "release/**",
      "release-*/**",
      "release-staging/**",
      "src/stories/**",
      "tempo/tempobook/**",
      "uploads/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.es2021,
        ...globals.node,
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "@typescript-eslint/ban-ts-comment": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-unsafe-function-type": "off",
      "@typescript-eslint/no-unused-vars": "off",
      "no-empty": [
        "error",
        {
          "allowEmptyCatch": true
        }
      ],
      "no-restricted-imports": [
        "error",
        {
          "paths": [
            {
              "name": "lucide-react",
              "message": "Use hugeicons-react for all icons. Import the equivalent *Icon component instead."
            },
            {
              "name": "react-icons",
              "message": "Use hugeicons-react for all icons. Import the equivalent *Icon component instead."
            }
          ]
        }
      ],
      "react-hooks/exhaustive-deps": "off"
    },
  },
);
