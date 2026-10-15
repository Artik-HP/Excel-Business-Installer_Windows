import { expect, it } from "vitest";
import { createRequire } from "node:module";
const { signingOptions } = createRequire(import.meta.url)(
  "../scripts/signing.cjs",
) as {
  signingOptions: (env: Record<string, string>) => {
    forceCodeSigning: boolean;
    signExecutable: boolean;
    signtoolOptions?: {
      signingHashAlgorithms: string[];
      rfc3161TimeStampServer: string;
      certificateSha1?: string;
    };
  };
};
it("keeps unsigned builds explicit and refuses a signed release without a certificate", () => {
  expect(signingOptions({})).toEqual({
    forceCodeSigning: false,
    signExecutable: false,
  });
  expect(() => signingOptions({ STOREFLOW_SIGN: "required" })).toThrow(
    "exactly one",
  );
  expect(() => signingOptions({ STOREFLOW_SIGN: "yes" })).toThrow("must be");
});
it("uses a real store identity, SHA-256 signing and RFC3161 timestamping without putting passwords in config", () => {
  const options = signingOptions({
    STOREFLOW_SIGN: "required",
    STOREFLOW_CERT_SHA1: "A".repeat(40),
    CSC_KEY_PASSWORD: "must-not-leak",
  });
  expect(options.forceCodeSigning).toBe(true);
  expect(options.signExecutable).toBe(true);
  expect(options.signtoolOptions?.signingHashAlgorithms).toEqual(["sha256"]);
  expect(options.signtoolOptions?.rfc3161TimeStampServer).toBe(
    "http://timestamp.digicert.com",
  );
  expect(JSON.stringify(options)).not.toContain("must-not-leak");
  expect(() =>
    signingOptions({ STOREFLOW_SIGN: "required", STOREFLOW_CERT_SHA1: "bad" }),
  ).toThrow("40 hexadecimal");
  expect(() =>
    signingOptions({
      STOREFLOW_SIGN: "required",
      STOREFLOW_CERT_SHA1: "A".repeat(40),
      STOREFLOW_CERT_SUBJECT: "Other",
    }),
  ).toThrow("exactly one");
});
