const { defineConfig } = require("eslint/config");
const raycastConfig = require("@raycast/eslint-config");

module.exports = defineConfig([
  ...raycastConfig,
  {
    files: ["src/core/**/*.{ts,tsx}", "cli/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@raycast/api",
              message: "Keep src/core and cli free of Raycast imports; inject Raycast-specific dependencies from src/lib.",
            },
            {
              name: "@raycast/utils",
              message: "Keep src/core and cli free of Raycast imports; inject Raycast-specific dependencies from src/lib.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ImportExpression[source.value='@raycast/api'], ImportExpression[source.value='@raycast/utils'], CallExpression[callee.name='require'][arguments.0.value='@raycast/api'], CallExpression[callee.name='require'][arguments.0.value='@raycast/utils']",
          message: "Keep src/core and cli free of dynamic Raycast imports; inject Raycast-specific dependencies from src/lib.",
        },
      ],
    },
  },
  { ignores: ["assets/**", ".test-build/**"] },
]);
