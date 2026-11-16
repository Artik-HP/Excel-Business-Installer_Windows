import ts from "typescript-eslint";
export default ts.config(
  { ignores: ["node_modules/**", "dist/**", "release/**", "local-work/**", "test-results/**", "audit-evidence/**", "audit-remediation/evidence/**", "audit-remediation-results/evidence/**"] },
  ...ts.configs.recommended,
  {
    files: ["**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
);
