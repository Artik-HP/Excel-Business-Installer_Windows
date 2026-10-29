export const formulas = {
  ru: {
    fxTitle: "Формулы и совместимость Excel",
    fxVersion: "Версия Excel",
    fxProvider: "Сервис для формулы",
    fxTask: "Что должна рассчитать формула",
    fxExampleTask:
      "Рассчитать заказ: округлить вверх положительную разницу между потребностью 10 и остатком 3.",
    fxHeaders: "Включить названия столбцов открытой таблицы",
    fxPrepare: "Подготовить запрос",
    fxPrompt: "Запрос для выбранного сайта",
    fxCopy: "Скопировать запрос",
    fxOpen: "Открыть сайт",
    fxCopied: "Запрос скопирован. Вставьте его на выбранном сайте.",
    fxPrivacy:
      "Сайт открывается в браузере. Запрос и файлы не отправляются автоматически. В запрос можно включить названия столбцов; строки данных не включаются.",
    fxFormula: "Полученная Excel-формула",
    fxSyntax: "Язык формулы",
    fxEnglish: "Английские функции, запятые",
    fxRussian: "Русские функции, точки с запятой",
    fxCheck: "Проверить формулу",
    fxReady: "Проверка версии и структуры пройдена",
    fxNormalized: "Формула для XLSX",
    fxLimit:
      "Проверка использует встроенный справочник функций и не вычисляет результат. Неизвестные функции, именованные диапазоны и внешние ссылки требуют ручной проверки. Результат пересчитает Excel.",
    fxCell: "Ячейка для формулы (например D2)",
    fxExport: "Вставить в копию и сохранить XLSX",
    fxSaved: "XLSX сохранён. Откройте его в Excel для пересчёта.",
    fxExportHint:
      "Для XLSX создаётся копия исходной книги с новой формулой, оформлением и прежними формулами. Несохранённые правки редактора в неё не включаются. Для других форматов сохраняется таблица данных. Выбранная обычная ячейка заменяется в копии; существующие формулы защищены. Без книги создаётся Sheet1.",
    fxExample:
      "Рабочий пример для всех версий: =IFERROR(ROUNDUP(MAX(0,10-3),0),0). Ожидаемый результат в Excel: 7.",
    fxCompatibility: "Проверить совместимость книги",
    fxCompatible: "Несовместимые функции из справочника не найдены",
    fxUnknown: "Непроверенные функции",
    fxBlocked: "Функции недоступны в выбранной версии",
    fxNotes: "Что учесть (вставке не мешает)",
    fxProfileHint:
      "Профиль проверяет доступность известных функций. Он не заменяет открытие и пересчёт всей книги в нужном Excel.",
  },
  uk: {
    fxTitle: "Формули та сумісність Excel",
    fxVersion: "Випуск Excel",
    fxProvider: "Сервіс для формули",
    fxTask: "Що має обчислити формула",
    fxExampleTask:
      "Обчислити замовлення: округлити вгору додатну різницю між потребою 10 і залишком 3.",
    fxHeaders: "Додати назви стовпців відкритої таблиці",
    fxPrepare: "Підготувати запит",
    fxPrompt: "Запит для вибраного сайту",
    fxCopy: "Скопіювати запит",
    fxOpen: "Відкрити сайт",
    fxCopied: "Запит скопійовано. Вставте його на вибраному сайті.",
    fxPrivacy:
      "Сайт відкривається у браузері. Запит і файли не надсилаються автоматично. До запиту можна додати назви стовпців; рядки даних не додаються.",
    fxFormula: "Отримана Excel-формула",
    fxSyntax: "Мова формули",
    fxEnglish: "Англійські функції, коми",
    fxRussian: "Російські функції, крапки з комою",
    fxCheck: "Перевірити формулу",
    fxReady: "Перевірку версії та структури пройдено",
    fxNormalized: "Формула для збереження XLSX",
    fxLimit:
      "Перевірка використовує вбудований довідник функцій і не обчислює результат. Невідомі функції, іменовані діапазони та зовнішні посилання потребують ручної перевірки. Результат перерахує Excel.",
    fxCell: "Комірка для формули (наприклад D2)",
    fxExport: "Вставити в копію та зберегти XLSX",
    fxSaved: "XLSX збережено. Відкрийте його в Excel для перерахунку.",
    fxExportHint:
      "Для XLSX створюється копія початкової книги з новою формулою, оформленням та попередніми формулами. Незбережені правки редактора не додаються. Для інших форматів зберігається таблиця даних. Вибрана звичайна комірка замінюється в копії; наявні формули захищені. Без книги створюється Sheet1.",
    fxExample:
      "Робочий приклад для всіх випусків: =IFERROR(ROUNDUP(MAX(0,10-3),0),0). Очікуваний результат в Excel: 7.",
    fxCompatibility: "Перевірити сумісність книги",
    fxCompatible: "Несумісних функцій із довідника не знайдено",
    fxUnknown: "Неперевірені функції",
    fxBlocked: "Функції відсутні у вибраному випуску",
    fxNotes: "Що врахувати (вставці не заважає)",
    fxProfileHint:
      "Профіль перевіряє доступність відомих функцій. Він не замінює відкриття та перерахунок усієї книги в потрібному Excel.",
  },
  en: {
    fxTitle: "Formulas and Excel compatibility",
    fxVersion: "Excel edition",
    fxProvider: "Formula service",
    fxTask: "What should the formula calculate",
    fxExampleTask:
      "Calculate an order: round up the positive difference between demand of 10 and stock of 3.",
    fxHeaders: "Include column headers from the open table",
    fxPrepare: "Prepare prompt",
    fxPrompt: "Prompt for the selected website",
    fxCopy: "Copy prompt",
    fxOpen: "Open website",
    fxCopied: "Prompt copied. Paste it into the selected website.",
    fxPrivacy:
      "The website opens in your browser. Prompts and files are not sent automatically. You can include column headers; data rows are never included.",
    fxFormula: "Returned Excel formula",
    fxSyntax: "Formula language",
    fxEnglish: "English functions, commas",
    fxRussian: "Russian functions, semicolons",
    fxCheck: "Check formula",
    fxReady: "Version and structure checks passed",
    fxNormalized: "Formula for XLSX export",
    fxLimit:
      "This check uses a built-in function catalogue and does not calculate results. Unknown functions, named ranges and external references require manual review. Excel recalculates the result.",
    fxCell: "Formula cell (for example D2)",
    fxExport: "Insert into a copy and save XLSX",
    fxSaved: "XLSX saved. Open it in Excel to recalculate.",
    fxExportHint:
      "For XLSX, creates a copy of the source workbook retaining formatting and existing formulas. Unsaved editor changes are not included. Other formats export a data table. The selected ordinary cell is replaced in the copy; existing formulas are protected. Without a workbook, Sheet1 is created.",
    fxExample:
      "Working example for every edition: =IFERROR(ROUNDUP(MAX(0,10-3),0),0). Expected Excel result: 7.",
    fxCompatibility: "Check workbook compatibility",
    fxCompatible: "No incompatible functions found in the catalogue",
    fxUnknown: "Unverified functions",
    fxBlocked: "Functions unavailable in the selected edition",
    fxNotes: "Please note (does not block the insert)",
    fxProfileHint:
      "The profile checks known function availability. It does not replace opening and recalculating the entire workbook in the required Excel edition.",
  },
};
