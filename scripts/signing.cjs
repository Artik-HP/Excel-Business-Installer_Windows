const fs = require("node:fs");
const path = require("node:path");
/** Explicit opt-in; signed release builds fail closed if a real identity is missing. */
function signingOptions(env = process.env) {
  const mode = env.STOREFLOW_SIGN || "off";
  if (!["off", "required"].includes(mode))
    throw new Error("STOREFLOW_SIGN must be off or required");
  if (mode === "off") return { forceCodeSigning: false, signExecutable: false };
  const file = env.STOREFLOW_CERT_FILE;
  const sha = env.STOREFLOW_CERT_SHA1;
  const subject = env.STOREFLOW_CERT_SUBJECT;
  if ([file, sha, subject, env.CSC_LINK].filter(Boolean).length !== 1)
    throw new Error(
      "Signed release requires exactly one certificate source: STOREFLOW_CERT_FILE, STOREFLOW_CERT_SHA1, STOREFLOW_CERT_SUBJECT or CSC_LINK",
    );
  if (file && (!path.isAbsolute(file) || !fs.statSync(file).isFile()))
    throw new Error(
      "Certificate file must be an existing absolute PFX/P12 path",
    );
  if (sha && !/^[0-9a-f]{40}$/i.test(sha))
    throw new Error(
      "Certificate SHA1 thumbprint must contain 40 hexadecimal characters",
    );
  const timestamp =
    env.STOREFLOW_TIMESTAMP_URL || "http://timestamp.digicert.com";
  const url = new URL(timestamp);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Invalid timestamp server URL");
  return {
    forceCodeSigning: true,
    signExecutable: true,
    signtoolOptions: {
      ...(file ? { certificateFile: file } : {}),
      ...(sha ? { certificateSha1: sha } : {}),
      ...(subject ? { certificateSubjectName: subject } : {}),
      signingHashAlgorithms: ["sha256"],
      rfc3161TimeStampServer: timestamp,
      timeStampServer: timestamp,
    },
  };
}
module.exports = { signingOptions };
