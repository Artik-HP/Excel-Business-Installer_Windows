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

Если редактор удерживает открытым `release/win-unpacked/resources/app.asar`
(сборка падает с `EBUSY`), можно собрать в другой каталог:

```powershell
$env:STOREFLOW_BUILD_OUT = 'C:\temp\storeflow-out'
npx electron-builder --config electron-builder.cjs --win nsis --x64
```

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

Проверка готового EXE в отдельной временной базе:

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
(typecheck, lint, тесты, аудит зависимостей, `build:win`, артефакты установщика).
Workflow подготовлен, но **на этой машине не запускался**: результаты CI не
проверены. Подробные фактические результаты сборки/запуска — в
[EXPANSION_PLAN.md](EXPANSION_PLAN.md) и [STORE_MANAGER_PROGRESS.md](STORE_MANAGER_PROGRESS.md).

## Известные барьеры окружения

- Windows Code Integrity может блокировать запуск свежесобранного неподписанного EXE
  (`spawn UNKNOWN` при сборке NSIS, код 4551 при запуске). Это политика машины, а не
  ошибка приложения; помогает повторный запуск или подпись.
- VS Code и другие Electron-программы кэшируют открытые `.asar`, из-за чего каталог
  `release/win-unpacked` может не удаляться (используйте `STOREFLOW_BUILD_OUT`).
