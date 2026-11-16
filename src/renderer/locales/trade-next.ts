export const tradeNext = {
  ru: {
    tradeLedgerAvailable: "Доступно в учёте при просмотре",
    tradeHistoryLimit:
      "На экране первые 100 строк; экспорт содержит весь результат.",
    tf_incomingReceived: "Уже получено",
    tf_incomingDate: "Дата поступления",
    tradeAsOf: "Дата расчёта поступлений",
    tradeDatedHint:
      "При сопоставленной дате учитывается только неполученный остаток от даты расчёта до конца дней покрытия включительно. Просроченное и более позднее исключается. Полученное уже должно входить в остаток. Одна строка — одна агрегированная партия.",
    tradeReceived: "Уже получено",
    tradeOverdue: "Просрочено",
    tradeLater: "После горизонта",
    tradeLedgerTitle: "План и учётные перемещения",
    tradeLedgerHint:
      "Сопоставьте точки. SKU должен точно совпасть с активным каталогом. Черновики не меняют остатки; отдельное проведение отправляет товар в путь без автоматической приёмки.",
    tradeLedgerStore: "Точка учёта для",
    tradeLedgerPreview: "Предпросмотр черновиков",
    tradeLedgerCreate: "Сохранить комплект черновиков",
    tradeLedgerCreateConfirm:
      "Сохранить этот комплект? Остатки и исходные таблицы останутся прежними.",
    tradeLedgerList: "Показать мои комплекты",
    tradeLedgerPost: "Провести комплект",
    tradeLedgerPostConfirm:
      "Отправить все перемещения комплекта в путь? Текущие остатки, резервы и партии будут проверены. При ошибке откатится весь комплект. Получение подтверждается отдельно.",
    tradeLedgerCancel: "Отменить черновики",
    tradeLedgerCancelConfirm:
      "Отменить этот комплект черновиков? Складские движения не создавались.",
    tradeLedgerEmpty:
      "Комплектов нет. Доступно до 100 комплектов текущего пользователя и режима, сначала черновики.",
    tradeLedgerDraft: "Черновик",
    tradeLedgerPosted: "Отправлен в путь",
    tradeLedgerCancelled: "Отменён",
    tradeLedgerLines: "Позиций",
    tradeLedgerPreviewNote:
      "Количество в учётных единицах. При проведении используются текущая себестоимость и штатные правила склада.",
    tradeHistoryTitle: "XYZ и сезонность по месяцам",
    tradeHistoryHint:
      "Сопоставьте месячные количества. XYZ требует минимум 3 месяца, сезонность — 24 последовательных месяца. X ≤10%, Y ≤25%, иначе Z. Это описание истории; закупка и перемещения автоматически не меняются.",
    tradeHistoryMonth: "Месяц",
    tradeHistoryColumn: "Столбец продаж",
    tradeHistoryAdd: "Добавить месяц",
    tradeHistoryRemove: "Убрать месяц",
    tradeHistorySuggest: "Сопоставить столбцы ГГГГ-ММ",
    tradeHistoryCalculate: "Рассчитать XYZ и сезонность",
    tradeHistoryExport: "Экспорт XYZ и сезонности",
    tradeHistoryReason: "Ограничение",
    tradeHistoryIndex: "Индексы месяцев 1–12",
    tradeHistoryExample: "Пример месячной истории",
    tradeHistoryExampleHint:
      "Заголовки 2025-01, 2025-02 и далее — отдельные месячные количества; SKU и Store остаются текстом. При двух годах с продажами 20 в январе и 10 в остальных месяцах индекс января равен 1,8462. Годовой итог без месяцев не подходит.",
  },
  uk: {
    tradeLedgerAvailable: "Доступно в обліку під час перегляду",
    tradeHistoryLimit:
      "На екрані перші 100 рядків; експорт містить весь результат.",
    tf_incomingReceived: "Вже отримано",
    tf_incomingDate: "Дата надходження",
    tradeAsOf: "Дата розрахунку надходжень",
    tradeDatedHint:
      "Зіставлена дата враховує лише неотриманий залишок від дати розрахунку до кінця горизонту включно. Прострочене й пізніше виключається. Отримане вже має входити до залишку. Один рядок — одна агрегована партія.",
    tradeReceived: "Вже отримано",
    tradeOverdue: "Прострочено",
    tradeLater: "Після горизонту",
    tradeLedgerTitle: "План та облікові переміщення",
    tradeLedgerHint:
      "Зіставте точки. SKU має точно відповідати активному каталогу. Чернетки не змінюють залишки; окреме проведення відправляє товар у дорогу без автоматичного приймання.",
    tradeLedgerStore: "Точка обліку для",
    tradeLedgerPreview: "Перегляд чернеток",
    tradeLedgerCreate: "Зберегти комплект чернеток",
    tradeLedgerCreateConfirm:
      "Зберегти цей комплект? Залишки та вихідні таблиці не зміняться.",
    tradeLedgerList: "Показати мої комплекти",
    tradeLedgerPost: "Відправити комплект",
    tradeLedgerPostConfirm:
      "Відправити всі переміщення в дорогу? Поточні залишки, резерви та партії буде перевірено. Помилка скасовує весь комплект. Отримання підтверджується окремо.",
    tradeLedgerCancel: "Скасувати чернетки",
    tradeLedgerCancelConfirm:
      "Скасувати цей комплект чернеток? Складських рухів ще немає.",
    tradeLedgerEmpty:
      "Комплектів немає. Доступно до 100 комплектів поточного користувача та режиму, спочатку чернетки.",
    tradeLedgerDraft: "Чернетка",
    tradeLedgerPosted: "Відправлено в дорогу",
    tradeLedgerCancelled: "Скасовано",
    tradeLedgerLines: "Позицій",
    tradeLedgerPreviewNote:
      "Кількість в облікових одиницях. Проведення використовує поточну собівартість і штатні правила складу.",
    tradeHistoryTitle: "XYZ та сезонність за місяцями",
    tradeHistoryHint:
      "Зіставте місячні кількості. XYZ потребує мінімум 3 місяці, сезонність — 24 послідовні місяці. X ≤10%, Y ≤25%, інакше Z. Це опис історії; закупівля та переміщення автоматично не змінюються.",
    tradeHistoryMonth: "Місяць",
    tradeHistoryColumn: "Стовпець продажів",
    tradeHistoryAdd: "Додати місяць",
    tradeHistoryRemove: "Прибрати місяць",
    tradeHistorySuggest: "Зіставити стовпці РРРР-ММ",
    tradeHistoryCalculate: "Розрахувати XYZ та сезонність",
    tradeHistoryExport: "Експорт XYZ та сезонності",
    tradeHistoryReason: "Обмеження",
    tradeHistoryIndex: "Індекси місяців 1–12",
    tradeHistoryExample: "Приклад місячної історії",
    tradeHistoryExampleHint:
      "Заголовки 2025-01, 2025-02 тощо — окремі місячні кількості; SKU та Store залишаються текстом. За два роки з продажами 20 у січні та 10 в інших місяцях індекс січня — 1,8462. Річного підсумку без місяців недостатньо.",
  },
  en: {
    tradeLedgerAvailable: "Available inventory at preview",
    tradeHistoryLimit:
      "The screen shows the first 100 rows; export includes the whole result.",
    tf_incomingReceived: "Already received",
    tf_incomingDate: "Receipt due date",
    tradeAsOf: "Receipts calculation date",
    tradeDatedHint:
      "A mapped date includes only the outstanding receipt between the calculation date and the inclusive coverage horizon. Overdue and later receipts are excluded. Received goods must already be in stock. One row represents one aggregated batch.",
    tradeReceived: "Already received",
    tradeOverdue: "Overdue",
    tradeLater: "Beyond horizon",
    tradeLedgerTitle: "Plan and inventory transfers",
    tradeLedgerHint:
      "Map stores explicitly. SKU must exactly match the active catalog. Drafts leave stock unchanged; separate posting sends goods in transit without automatic receipt.",
    tradeLedgerStore: "Inventory store for",
    tradeLedgerPreview: "Preview transfer drafts",
    tradeLedgerCreate: "Save draft batch",
    tradeLedgerCreateConfirm:
      "Save this batch? Stock and source tables will stay unchanged.",
    tradeLedgerList: "Show my batches",
    tradeLedgerPost: "Post transfer batch",
    tradeLedgerPostConfirm:
      "Send all transfers in transit? Current stock, reservations and lots will be checked. Any failure rolls back the whole batch. Receipt is confirmed separately.",
    tradeLedgerCancel: "Cancel drafts",
    tradeLedgerCancelConfirm:
      "Cancel this draft batch? No inventory movements have been created.",
    tradeLedgerEmpty:
      "No batches. Up to 100 batches belong to the current user and mode, with drafts first.",
    tradeLedgerDraft: "Draft",
    tradeLedgerPosted: "Sent in transit",
    tradeLedgerCancelled: "Cancelled",
    tradeLedgerLines: "Lines",
    tradeLedgerPreviewNote:
      "Quantities use inventory units. Posting uses current cost and the existing inventory rules.",
    tradeHistoryTitle: "Monthly XYZ and seasonality",
    tradeHistoryHint:
      "Map monthly quantities. XYZ requires at least 3 months; seasonality requires 24 consecutive months. X ≤10%, Y ≤25%, otherwise Z. These describe history; purchase and transfer recommendations are not changed automatically.",
    tradeHistoryMonth: "Month",
    tradeHistoryColumn: "Sales column",
    tradeHistoryAdd: "Add month",
    tradeHistoryRemove: "Remove month",
    tradeHistorySuggest: "Map YYYY-MM columns",
    tradeHistoryCalculate: "Calculate XYZ and seasonality",
    tradeHistoryExport: "Export XYZ and seasonality",
    tradeHistoryReason: "Limitation",
    tradeHistoryIndex: "Month indices 1–12",
    tradeHistoryExample: "Monthly history example",
    tradeHistoryExampleHint:
      "Headers 2025-01, 2025-02 and onward contain monthly quantities; SKU and Store remain text. Two years with January sales of 20 and other months of 10 yield a January index of 1.8462. An annual total without months is insufficient.",
  },
};
