// Standard MSI build; WiX validation is enabled. Use an isolated output directory.
const path = require("node:path");
const { build, Platform, Arch } = require("electron-builder");
const base = require("../electron-builder.cjs");
const output = process.argv[2];
if (!output || !path.isAbsolute(output))
  throw new Error("Absolute audit output directory required");
console.log("Standard MSI build: WiX ICE validation enabled.");
build({
  targets: Platform.WINDOWS.createTarget(["msi"], Arch.x64),
  // На CI electron-builder сам включает публикацию и требует GH_TOKEN; эта сборка ничего не публикует.
  publish: "never",
  config: {
    ...base,
    directories: { ...base.directories, output },
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
