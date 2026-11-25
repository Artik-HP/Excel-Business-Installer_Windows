const { brand } = require("./dist/main/shared/brand.js");
const { signingOptions } = require("./scripts/signing.cjs");
const signing = signingOptions();
const activation = require("./assets/activation-public-key.json");
const verificationBuild = process.env.STOREFLOW_VERIFICATION_BUILD === "1" &&
  activation.edition === "verification" && Boolean(activation.verificationRoot);
module.exports = {
  forceCodeSigning: signing.forceCodeSigning,
  appId: brand.appId,
  productName: brand.fullName,
  // electron-builder берёт издателя (реестр «Установка и удаление», свойства EXE, MSI) только из author.name:
  // строка вместо объекта оставляла поле «Издатель» пустым.
  extraMetadata: { version: brand.version, author: { name: brand.developer } },
  // Emit updater metadata in a source ZIP or CI without a publishing token.
  publish: { provider: "github", owner: "Artik-HP", repo: "Excel-Business-Installer_Windows" },
  // STOREFLOW_BUILD_OUT позволяет собирать вне рабочей папки (например, когда редактор
  // удерживает открытым release/win-unpacked/resources/app.asar).
  directories: { output: process.env.STOREFLOW_BUILD_OUT || "release" },
  // FINAL_REPORT.md в поставку не входит: он содержит контрольные суммы самих установщиков, а файл не может
  // содержать собственную сумму (отчёт лежит рядом с установщиками в release и в репозитории).
  files: [
    "dist/**/*",
    "assets/**/*",
    "package.json",
    "README.md",
    "docs/*.md",
    "!docs/FINAL_REPORT.md",
    "docs/*.txt",
    "docs/*.html",
    // Vite embeds these libraries in the renderer. Keep their notices in docs/.
    "!node_modules/{lucide-react,react,react-dom,scheduler}/**/*",
    // Node uses exceljs/lib and the SheetJS entry points. Keep SheetJS code pages.
    "!node_modules/exceljs/dist/**/*",
    "!node_modules/xlsx/dist/xlsx.*",
  ],
  asar: true,
  extraFiles: [
    { from: "docs", to: "docs", filter: ["*.md", "*.txt", "*.html", "!FINAL_REPORT.md"] },
    { from: "README.md", to: "README.md" },
  ],
  // «Предохранители» Electron: по умолчанию собранный EXE умеет работать как обычный Node (ELECTRON_RUN_AS_NODE),
  // принимает NODE_OPTIONS и грузит приложение не только из app.asar, а целостность asar не проверяет.
  // Всё это — известные способы подменить код программы или запустить свой скрипт под её именем.
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    // Playwright uses --inspect only in the explicitly isolated verification build.
    enableNodeCliInspectArguments: verificationBuild,
    // Интерфейс загружается как file://, ему нужны эти права.
    grantFileProtocolExtraPrivileges: true,
  },
  npmRebuild: false,
  win: {
    icon: brand.icon,
    target: ["nsis", "portable"],
    signExecutable: signing.signExecutable,
    ...(signing.signtoolOptions
      ? { signtoolOptions: signing.signtoolOptions }
      : {}),
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    // Ярлык рабочего стола создаёт и удаляет build/installer.nsh по выбору пользователя
    // (интерактивный чекбокс, по умолчанию включён). Ярлык «Пуск» создаётся всегда.
    createDesktopShortcut: false,
    createStartMenuShortcut: true,
    // Данные пользователя не удаляются; в интерактивном режиме деинсталлятор спрашивает отдельно.
    deleteAppDataOnUninstall: false,
    // Русский — язык по умолчанию (первый в списке).
    installerLanguages: ["ru_RU", "uk_UA", "en_US"],
    artifactName: "StoreFlow-Setup-${version}.exe",
  },
  portable: { artifactName: "StoreFlow-Portable-${version}.exe" },
  msiProjectCreated: require("./scripts/msi-project.cjs"),
  msi: { oneClick: false, runAfterFinish: false },
};
