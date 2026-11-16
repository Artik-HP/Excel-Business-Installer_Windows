// Конфигурация ТОЛЬКО для проверки механики установщика на этой машине, не затрагивая установленную у пользователя копию.
// Тот же код и тот же скрипт NSIS (build/installer.nsh), но другая идентичность: отдельные appId, имя продукта,
// каталог, ключ реестра «Установка и удаление» и имена ярлыков. Рабочие данные программы (`%APPDATA%\storeflow-desktop`)
// проверочная сборка не трогает: запускать её можно только с параметром --smoke (он использует собственную временную папку).
// STOREFLOW_TEST_VERSION задаёт версию установщика для проверки обновления поверх (по умолчанию — версия программы).
const base = require("../../../../electron-builder.cjs");
module.exports = {
  ...base,
  appId: "com.storeflow.remediationtest",
  productName: "StoreFlow Remediation Test",
  extraMetadata: {
    ...base.extraMetadata,
    // Отдельное имя пакета => отдельная папка данных %APPDATA%storeflow-remediation-test: рабочие данные не затрагиваются
    // даже при запуске установленной проверочной копии (например, хук деинсталлятора --remove-background-task).
    name: "storeflow-remediation-test",
    version: process.env.STOREFLOW_TEST_VERSION || base.extraMetadata.version,
  },
  directories: { output: process.env.STOREFLOW_BUILD_OUT_TEST },
  win: { ...base.win, target: ["nsis"] },
  nsis: { ...base.nsis, artifactName: "StoreFlow-InstallTest-${version}.exe" },
  portable: undefined,
  msi: undefined,
  msiProjectCreated: undefined,
};
