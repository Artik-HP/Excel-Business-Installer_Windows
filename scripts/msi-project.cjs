const fs = require("node:fs/promises");

// VersionNT stays at 603 even on Windows 10/11. Check the actual 64-bit OS build in the registry.
// The generated project is transformed at the supported electron-builder hook, never in node_modules.
module.exports = async function msiProjectCreated(file) {
  let xml = await fs.readFile(file, "utf8");
  const old =
    /<Condition Message="Windows 7 and above is required">[\s\S]*?<\/Condition>/;
  if (!old.test(xml))
    throw new Error(
      "MSI template changed: review minimum Windows requirement before release",
    );
  xml = xml.replace(
    old,
    `<Property Id="SF_WINDOWS_BUILD">
      <RegistrySearch Id="SFWindowsBuild" Root="HKLM" Key="SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion" Name="CurrentBuildNumber" Type="raw" Win64="yes"/>
    </Property>
    <Condition Message="StoreFlow requires Windows 10 or Windows 11 (64-bit)."><![CDATA[Installed OR (VersionNT64 AND SF_WINDOWS_BUILD >= 10240)]]></Condition>`,
  );
  await fs.writeFile(file, xml);
};
