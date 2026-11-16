# Сборка Windows и установщик

На Windows x64 с Node 24 и npm:

```powershell
cd 'D:\Проекты\bisness-excel-desktop\Excel-Business-Installer_Windows'
npm ci
npm run build:win
```

Результат в `release`: NSIS `StoreFlow-Setup-<версия>.exe`, portable
`StoreFlow-Portable-<версия>.exe`, win-unpacked с основным EXE.
К конечному пользователю Node.js не требуется: runtime включён в Electron.
SQLite встроена в runtime; npmRebuild выключен, сторонних нативных модулей нет.
В ресурсы EXE включаются icon/metadata из `src/shared/brand.ts`; подпись отключена
через `signExecutable=false`. Для коммерческой цифровой подписи нужны реальные
сертификат и защищённый процесс подписания. Неподписанный EXE может вызывать SmartScreen.

Издатель («Издатель» в «Параметры → Приложения», свойства EXE, производитель MSI) берётся из
`author.name`: в `package.json` и `electron-builder.cjs` это объект `{ name: "StoreFlow" }`. Строка
вместо объекта оставляла издателя пустым, а в свойствах EXE оставалась запись Electron «GitHub, Inc.».

## Сборка вне папки проекта (`STOREFLOW_BUILD_OUT`)

Для локальной проверочной сборки без публикации используйте новый отдельный каталог и явный режим проверки отсутствующих updater metadata:

```powershell
$env:STOREFLOW_BUILD_OUT = Join-Path $env:LOCALAPPDATA ("StoreFlowQA\" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
npm run build:win -- --publish never
node scripts/verify-package.mjs "$env:STOREFLOW_BUILD_OUT" "$env:STOREFLOW_BUILD_OUT\verification.json" --local-no-update
```

Команды запускаются из корня StoreFlow. Режим `--local-no-update` допускает отсутствие `latest.yml` у сборки `--publish never`; сверка скомпилированных файлов, документов, README и артефактов сохраняется. Без флага проверка релиза остаётся строгой. Сборка не устанавливает приложение и не подтверждает цифровую подпись. Прежние примеры и результаты ниже относятся к указанным в них выпускам.

Результат можно собрать в другой каталог. Это нужно в двух случаях: редактор удерживает открытым
`release/win-unpacked/resources/app.asar` (сборка падает с `EBUSY`) и **Windows 11 с «Управлением
приложениями» (Smart App Control)** — см. «Известные барьеры окружения». Порядок, которым собраны
итоговые файлы 0.2.0:

```powershell
cd 'D:\Проекты\bisness-excel-desktop\Excel-Business-Installer_Windows'
$env:STOREFLOW_BUILD_OUT = "$env:LOCALAPPDATA\Temp\storeflow-final-build"
npm run build
npm run licenses
npx electron-builder --config electron-builder.cjs --win nsis portable --x64
Remove-Item Env:\STOREFLOW_BUILD_OUT
```

Проверенные файлы затем копируются в `release` вместе с `SHA256SUMS-<версия>.txt`; запускать и проверять
их нужно из каталога сборки на системном диске, а не из папки проекта.

## Предохранители Electron (`electronFuses` в `electron-builder.cjs`)

Собранный EXE записывает настройки безопасности прямо в бинарник Electron:

| Предохранитель | Значение | Что это значит |
|---|---|---|
| `runAsNode` | выключен | EXE не работает как обычный Node: `ELECTRON_RUN_AS_NODE=1 StoreFlow.exe -e "…"` запускает программу, а не скрипт |
| `enableNodeOptionsEnvironmentVariable` | выключен | переменная `NODE_OPTIONS` игнорируется |
| `onlyLoadAppFromAsar` | включён | код загружается только из `resources/app.asar`, подмена папкой `resources/app` не действует |
| `enableEmbeddedAsarIntegrityValidation` | включён | при запуске проверяется целостность `app.asar` |
| `enableNodeCliInspectArguments` | **выключен в обычной сборке** | Playwright использует `--inspect` только в отдельном verification EXE; его создание требует одновременно `STOREFLOW_VERIFICATION_BUILD=1` и verification-конфигурации с отдельными anchors. Штатный verify-package проверяет выключенный fuse обычного EXE |
| `grantFileProtocolExtraPrivileges` | включён | интерфейс загружается как `file://` и нуждается в этих правах |

Проверить значения в готовом EXE:

```powershell
npx @electron/fuses read --app "$env:LOCALAPPDATA\Temp\storeflow-final-build\win-unpacked\StoreFlow Business Manager.exe"
```

Скрипты проверки и тесты, которым раньше нужен был `ELECTRON_RUN_AS_NODE`, его не используют (в них эта
переменная удаляется из окружения). Собранные EXE нельзя запускать без изолированной папки данных:
для проверок используйте `--smoke` (временная папка) или `--verify` вместе с `STOREFLOW_TEST_DATA`.

## MSI (необязательно)

`electron-builder` собирает MSI через WiX. NSIS-установщик остаётся основным: в MSI нет страницы с флажком
ярлыка (оба ярлыка создаются всегда), а установка идёт для текущего пользователя в
`%LOCALAPPDATA%\Programs\storeflow-desktop`. Проверка ICE, которую `light.exe` запускает при сборке,
без прав администратора падает с `LGHT1105`, поэтому MSI собирается с пропуском проверки — **файл не прошёл
формальную валидацию Windows Installer**, хотя устанавливается, запускается и удаляется (проверено).
Временный конфиг лежит вне репозитория:

```js
// builder-msi.cjs
module.exports = { ...require('<путь к проекту>/electron-builder.cjs'), msi: { additionalLightArgs: ['-sval'] } };
```

```powershell
$env:STOREFLOW_BUILD_OUT = "$env:LOCALAPPDATA\Temp\storeflow-msi-build"
npx electron-builder --config <путь>\builder-msi.cjs --win msi --x64 --prepackaged <каталог сборки>\win-unpacked
Remove-Item Env:\STOREFLOW_BUILD_OUT
```

Тихая установка и удаление: `msiexec /i StoreFlow-Setup-0.2.0.msi /qn` и `msiexec /x StoreFlow-Setup-0.2.0.msi /qn`.
Данные пользователя при удалении не затрагиваются.

## Что делает установщик (NSIS, `build/installer.nsh`)

- **Страница «Ярлыки»** после выбора каталога: интерактивный чекбокс
  «Создать ярлык на рабочем столе», **по умолчанию включён**. Ярлык создаётся
  только если галочка стоит. Ярлык меню «Пуск» создаётся всегда.
- Ярлыки указывают на установленный `StoreFlow Business Manager.exe` (иконка берётся
  из самого EXE), а не на временные файлы или каталог разработки.
- Установка по умолчанию **«только для меня»** в `%LOCALAPPDATA%\Programs` — без
  прав администратора и без запроса UAC. Для всех пользователей: параметр `/allusers`.
- Языки мастера: русский (по умолчанию), украинский, английский.
- Для тихой установки: `StoreFlow-Setup.exe /S /currentuser` (ярлык рабочего стола
  по умолчанию создаётся; отключить — `--no-desktop-shortcut`).
- **Обновление** запуском новой версии поверх: старый деинсталлятор вызывается
  без удаления данных, ярлыки пересоздаются по выбору пользователя.
- **Удаление** убирает оба ярлыка и ключ реестра. База и резервные копии
  (`%APPDATA%\storeflow-desktop`) **не удаляются**; в интерактивном режиме
  деинсталлятор отдельно спрашивает «Удалить также данные пользователя?»
  (по умолчанию «Нет»). Тихое удаление (`/S`) и обновление данные не трогают;
  принудительное удаление: `--delete-app-data`.

## Проверка установщика

**Одним запуском:** `scripts/verify-release.ps1` проходит все проверки ниже и печатает таблицу ОК/ОШИБКА
(код 1, если что-то не прошло): мастер с флажком ярлыка включённым и выключенным, цель ярлыков, версия и
издатель в реестре и в свойствах EXE, совпадение установленных EXE и `app.asar` с собранными, дымовой запуск,
удаление через мастер с ответом «Нет», тихое удаление, обновление поверх старой версии, Portable, MSI,
неизменность рабочей базы. Скрипт отказывается работать, если программа уже установлена, и никогда не
отвечает «Да» на вопрос об удалении данных:

```powershell
.\scripts\verify-release.ps1 -BuildDir "$env:LOCALAPPDATA\Temp\storeflow-final-build" `
  -Msi "$env:LOCALAPPDATA\Temp\storeflow-msi-build\StoreFlow Business Manager 0.2.0.msi" `
  -Baseline "$env:LOCALAPPDATA\Temp\storeflow-baseline\StoreFlow-Setup-0.1.0.exe"
```

`-Msi` и `-Baseline` (установщик старой версии для проверки обновления) необязательны. Во время работы скрипт
управляет окнами мастера: не трогайте мышь и клавиатуру. Ниже — те же проверки по отдельности.

Скрипт `scripts/installer-gui-test.ps1` проходит настоящий мастер через UI
Automation и Win32-сообщения (клик по кнопке доставляется как `WM_COMMAND`;
`BM_CLICK` на странице nsDialogs не срабатывает, `SendMessage` блокируется на
время модальной страницы):

```powershell
# чекбокс включён / выключен
.\scripts\installer-gui-test.ps1 -Setup .\release\StoreFlow-Setup-0.2.0.exe -Desktop on  -Screenshot page.png
.\scripts\installer-gui-test.ps1 -Setup .\release\StoreFlow-Setup-0.2.0.exe -Desktop off
# удаление; на вопрос о данных отвечаем «Нет»
.\scripts\installer-gui-test.ps1 -Uninstaller "$env:LOCALAPPDATA\Programs\StoreFlow Business Manager\Uninstall StoreFlow Business Manager.exe" -DeleteData no
```

Скрипт никогда не запускает установленную программу. **Не используйте `-DeleteData yes`
на компьютере с реальными данными**: это сотрёт `%APPDATA%\storeflow-desktop`.

Проверка готового EXE в отдельной временной базе (при сборке в `STOREFLOW_BUILD_OUT` укажите EXE из
каталога сборки на системном диске):

```powershell
$env:STOREFLOW_PACKAGED_EXE = (Resolve-Path 'release/win-unpacked/StoreFlow Business Manager.exe').Path
npx playwright test
Remove-Item Env:\STOREFLOW_PACKAGED_EXE
node scripts/smoke.mjs "$env:LOCALAPPDATA\Programs\StoreFlow Business Manager\StoreFlow Business Manager.exe"
```

Тесты передают `--verify` и временный STOREFLOW_TEST_DATA; обычный запуск готового
приложения игнорирует эту переменную. `--smoke` открывает пустую временную базу,
делает screenshot и завершает процесс. Эти режимы не затрагивают рабочие данные.

## CI

`.github/workflows/build-windows.yml` повторяет локальную сборку на `windows-latest`
(typecheck, lint, тесты, аудит зависимостей, `build:win`, артефакты установщика);
UI-тесты (`playwright`) и проверку установщика в нём не запускаются. Workflow подготовлен, но
на GitHub запускался 4 раза (push ветки, не мной) и каждый раз падал на шаге `npm test`:
тесты миграции без фикстуры базы 0.1.0 в Git, тест путей `RUNNER~1`, затем красный регрессионный
AUDIT-XLSX-01. Исправления этих причин сделаны локально и на GitHub не отправлялись, поэтому
зелёный CI на текущем коде не подтверждён; изменённый workflow (UI-тесты, проверка пакета) не запускался. Подробные фактические результаты сборки/запуска — в
[EXPANSION_PLAN.md](EXPANSION_PLAN.md) и [STORE_MANAGER_PROGRESS.md](STORE_MANAGER_PROGRESS.md).

## Известные барьеры окружения

- **Windows 11 и «Управление приложениями» (Smart App Control).** На машине, где проходила приёмка
  (Windows 11 Home, сборка 10.0.26300), запуск свежесобранных неподписанных EXE из папки проекта на
  диске D: блокировался (журнал Code Integrity: события 3033, 3077, 3118), а сборка NSIS в папке проекта
  падала с `spawn UNKNOWN`. Сборка в каталоге на системном диске (`STOREFLOW_BUILD_OUT`, см. выше) прошла,
  а установленная, портативная и MSI-версии запускаются нормально. Настройки безопасности Windows не
  менялись; почему политика различает диски, отдельно не выяснялось. Для пользователей это значит:
  неподписанный установщик на компьютере с включённым Smart App Control может быть заблокирован
  полностью — решение только цифровая подпись (см. [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)).
- Другие политики Code Integrity (код 4551 при запуске) — тоже политика машины, а не ошибка
  приложения; помогает повторный запуск или подпись.
- VS Code и другие Electron-программы кэшируют открытые `.asar`, из-за чего каталог
  `release/win-unpacked` может не удаляться (используйте `STOREFLOW_BUILD_OUT`).
