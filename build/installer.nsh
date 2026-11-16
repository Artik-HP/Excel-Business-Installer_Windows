; =============================================================================
; StoreFlow Business Manager — расширение шаблона NSIS electron-builder.
; Файл подключается автоматически (build/installer.nsh).
;
;  * Страница «Ярлыки» с интерактивным чекбоксом «Создать ярлык на рабочем столе»
;    (по умолчанию включён). Ярлык «Пуск» создаётся всегда.
;  * Ярлык рабочего стола создаётся и удаляется здесь (в electron-builder.cjs
;    createDesktopShortcut=false), поэтому выбор пользователя соблюдается.
;  * Установка по умолчанию «только для меня»: права администратора не нужны.
;    Для всех пользователей: параметр /allusers.
;  * Пользовательские данные при удалении НЕ стираются без отдельного согласия
;    (вопрос по умолчанию «Нет»; тихое удаление и обновление данных не трогают).
;
; ВАЖНО: компиляция идёт с -WX (предупреждения = ошибки), поэтому всё, что нужно
; только установщику, обёрнуто в !ifndef BUILD_UNINSTALLER.
; Файл сохранён в UTF-8 с BOM — иначе NSIS читает кириллицу как ANSI.
; =============================================================================

!include nsDialogs.nsh
!include LogicLib.nsh
!include WinVer.nsh

; ---- Тексты (LCID: 1033 English, 1049 Русский, 1058 Українська) ----

LangString sfPageTitle 1033 "Shortcuts"
LangString sfPageTitle 1049 "Ярлыки"
LangString sfPageTitle 1058 "Ярлики"

LangString sfPageSubtitle 1033 "Choose where to place shortcuts to the program."
LangString sfPageSubtitle 1049 "Выберите, где разместить ярлыки программы."
LangString sfPageSubtitle 1058 "Виберіть, де розмістити ярлики програми."

LangString sfPageInfo 1033 "A Start menu shortcut is always created. You can also add a shortcut to the desktop."
LangString sfPageInfo 1049 "Ярлык в меню «Пуск» создаётся всегда. Дополнительно можно создать ярлык на рабочем столе."
LangString sfPageInfo 1058 "Ярлик у меню «Пуск» створюється завжди. Додатково можна створити ярлик на робочому столі."

LangString sfDesktopLabel 1033 "Create a desktop shortcut"
LangString sfDesktopLabel 1049 "Создать ярлык на рабочем столе"
LangString sfDesktopLabel 1058 "Створити ярлик на робочому столі"

LangString sfDeleteDataPrompt 1033 "Do you also want to delete StoreFlow user data (database, backups, settings)?$\r$\n$\r$\nChoose No to keep your data for a future installation."
LangString sfDeleteDataPrompt 1049 "Удалить также данные пользователя StoreFlow (база данных, резервные копии, настройки)?$\r$\n$\r$\nВыберите «Нет», чтобы сохранить данные для следующей установки."
LangString sfDeleteDataPrompt 1058 "Видалити також дані користувача StoreFlow (база даних, резервні копії, налаштування)?$\r$\n$\r$\nОберіть «Ні», щоб зберегти дані для наступного встановлення."

LangString sfAppBusy 1033 "The application file could not be removed. Close the application and try uninstalling again."
LangString sfAppBusy 1049 "Не удалось удалить файл программы. Закройте программу и повторите удаление."
LangString sfAppBusy 1058 "Не вдалося видалити файл програми. Закрийте програму та повторіть видалення."

!ifndef BUILD_UNINSTALLER

  Var sfDesktopWanted
  Var sfDesktopCheckbox

  ; Страница вставляется после выбора каталога (assistedInstaller.nsh).
  !macro customPageAfterChangeDir
    Page custom sfShortcutsPageCreate sfShortcutsPageLeave
  !macroend

  ; Установка только для текущего пользователя без запроса UAC.
  ; /allusers по-прежнему обрабатывается шаблоном раньше этого макроса.
  !macro customInstallMode
    StrCpy $isForceCurrentInstall "1"
  !macroend

  ; Значение по умолчанию: ярлык нужен. Для тихой установки его можно
  ; отключить параметром --no-desktop-shortcut (штатный параметр шаблона).
  !macro customInit
    ${IfNot} ${AtLeastWin10}
      MessageBox MB_OK|MB_ICONSTOP "StoreFlow requires Windows 10 or Windows 11 (64-bit)." /SD IDOK
      Quit
    ${EndIf}
    StrCpy $sfDesktopWanted "1"
    ${If} ${isNoDesktopShortcut}
      StrCpy $sfDesktopWanted "0"
    ${EndIf}
  !macroend

  ; Вставляется после установки файлов и записи реестра.
  !macro customInstall
    ${If} $sfDesktopWanted == "1"
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${Else}
      Delete "$newDesktopLink"
    ${EndIf}
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  !macroend

  ; Определение функций страницы — в customHeader: к этому моменту MUI2 и языки уже подключены.
  !macro customHeader
    Function sfShortcutsPageCreate
      ; Тихая установка и автообновление страницу не показывают.
      ${If} ${Silent}
      ${OrIf} ${isUpdated}
        Abort
      ${EndIf}
      !insertmacro MUI_HEADER_TEXT "$(sfPageTitle)" "$(sfPageSubtitle)"
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateLabel} 0 0 100% 24u "$(sfPageInfo)"
      Pop $0
      ${NSD_CreateCheckBox} 0 34u 100% 12u "$(sfDesktopLabel)"
      Pop $sfDesktopCheckbox
      ${If} $sfDesktopWanted == "1"
        ${NSD_Check} $sfDesktopCheckbox
      ${EndIf}
      nsDialogs::Show
    FunctionEnd

    Function sfShortcutsPageLeave
      ${NSD_GetState} $sfDesktopCheckbox $0
      ${If} $0 == ${BST_CHECKED}
        StrCpy $sfDesktopWanted "1"
      ${Else}
        StrCpy $sfDesktopWanted "0"
      ${EndIf}
    FunctionEnd
  !macroend

!else

  ; Remove only this user's scheduled background task before deleting the installed EXE.
  !macro customUnInit
    ${IfNot} ${isUpdated}
    IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 sfNoBackgroundTask
    nsExec::ExecToLog '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --remove-background-task'
    Pop $0
    sfNoBackgroundTask:
    ${EndIf}
  !macroend

  ; Удаление программы.
  !macro customUnInstall
    ; The background-task helper or a scanner may hold the image briefly after exit.
    ; Retry only our executable, before removing shortcuts, registration or user data.
    ; Updates keep electron-builder's atomic move/rollback implementation unchanged.
    ${IfNot} ${isUpdated}
      Push $R8
      StrCpy $R8 0
      sfRemoveExeRetry:
        IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 sfRemoveExeDone
        ClearErrors
        Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        IfErrors 0 sfRemoveExeDone
        IntOp $R8 $R8 + 1
        IntCmp $R8 50 sfRemoveExeBusy sfRemoveExeWait sfRemoveExeBusy
      sfRemoveExeWait:
        Sleep 200
        Goto sfRemoveExeRetry
      sfRemoveExeBusy:
        Pop $R8
        ${IfNot} ${Silent}
          MessageBox MB_OK|MB_ICONEXCLAMATION "$(sfAppBusy)"
        ${EndIf}
        SetErrorLevel 32
        Abort "$(sfAppBusy)"
      sfRemoveExeDone:
        Pop $R8
    ${EndIf}

    ; Ярлык рабочего стола создан нашим customInstall, шаблон его не удаляет.
    ${ifNot} ${isKeepShortcuts}
      WinShell::UninstShortcut "$oldDesktopLink"
      Delete "$oldDesktopLink"
      Delete "$newDesktopLink"
      System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
    ${endIf}

    ; Данные пользователя удаляются только после явного согласия в интерактивном
    ; режиме. Тихое удаление (/S) и обновление данные не трогают;
    ; для принудительного удаления есть штатный параметр --delete-app-data.
    ${IfNot} ${Silent}
    ${AndIfNot} ${isUpdated}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(sfDeleteDataPrompt)" /SD IDNO IDNO sfSkipDataDelete
      ; Electron всегда хранит данные в профиле пользователя.
      ${if} $installMode == "all"
        SetShellVarContext current
      ${endif}
      ; Защита: пустое имя превратило бы путь в "$APPDATA\" (весь Roaming).
      !ifdef APP_PACKAGE_NAME
        !if "${APP_PACKAGE_NAME}" != ""
          RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"
        !endif
      !endif
      !if "${APP_FILENAME}" != ""
        RMDir /r "$APPDATA\${APP_FILENAME}"
      !endif
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endif}
      sfSkipDataDelete:
    ${EndIf}
  !macroend

!endif
