const base = require('../../../../electron-builder.cjs');
module.exports = {
  ...base,
  appId: 'com.storeflow.remediationtest',
  productName: 'StoreFlow Remediation Test',
  extraMetadata: { ...base.extraMetadata, name:'storeflow-remediation-test', version:process.env.STOREFLOW_TEST_VERSION || base.extraMetadata.version },
  directories: { output:process.env.STOREFLOW_BUILD_OUT_TEST },
  win: { ...base.win, target:['nsis','msi'] },
  nsis: { ...base.nsis, runAfterFinish:false, artifactName:'StoreFlow-InstallTest-${version}.exe' },
  msi: { ...base.msi, runAfterFinish:false },
  portable: undefined,
};
