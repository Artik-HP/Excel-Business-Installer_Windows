// Audit-only artifact: normal MSI validation is deliberately NOT claimed to pass.
const path = require("node:path");
const { build, Platform, Arch } = require("electron-builder");
const base = require("../electron-builder.cjs");
const output = process.argv[2];
if (!output || !path.isAbsolute(output))
  throw new Error("Absolute audit output directory required");
console.log(
  "AUDIT ONLY: WiX ICE suppressed for installation diagnostics; standard MSI/ICE failure remains a finding.",
);
build({
  targets: Platform.WINDOWS.createTarget(["msi"], Arch.x64),
  config: {
    ...base,
    directories: { ...base.directories, output },
    msi: { additionalLightArgs: ["-sval"] },
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
