// Конфигурация ТОЛЬКО для проверки MSI на этой машине, не затрагивая установленную у пользователя копию и её MSI-регистрацию.
// Идентичность та же проверочная, что у electron-builder.install-test.cjs (appId, имя продукта, имя пакета => отдельные
// UpgradeCode, папка данных, ключ реестра и ярлыки). Рабочие данные программы проверочная сборка не трогает.
// STOREFLOW_TEST_VERSION задаёт версию MSI для проверки обновления поверх (по умолчанию — версия программы).
const base = require("../../../../electron-builder.cjs");
module.exports = {
  ...base,
  appId: "com.storeflow.remediationtest",
  productName: "StoreFlow Remediation Test",
  extraMetadata: {
    ...base.extraMetadata,
    name: "storeflow-remediation-test",
    version: process.env.STOREFLOW_TEST_VERSION || base.extraMetadata.version,
  },
  directories: { output: process.env.STOREFLOW_BUILD_OUT_TEST },
  win: { ...base.win, target: ["msi"] },
  nsis: undefined,
  portable: undefined,
};
